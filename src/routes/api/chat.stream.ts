import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { embedText, chatCompletionStream } from "@/lib/ai.server";

interface ReqBody {
  conversationId: string;
  documentId: string;
  message: string;
}

const SYSTEM_PROMPT = `You are an expert knowledge assistant. Answer the user's question using ONLY the provided context excerpts from their uploaded document.

Rules:
- Ground every claim in the context. If the answer isn't in the context, say so honestly.
- Cite sources inline using bracketed numeric markers like [1], [2] that correspond to the numbered excerpts.
- Be concise, accurate, and well-structured. Use Markdown for formatting when helpful.
- Never fabricate quotes, page numbers, or facts that aren't in the context.`;

export const Route = createFileRoute("/api/chat/stream")({
  server: {
    handlers: {
      OPTIONS: async () =>
        new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
          },
        }),
      POST: async ({ request }) => {
        const authHeader = request.headers.get("authorization");
        const token = authHeader?.replace(/^Bearer\s+/i, "");
        if (!token) return new Response("Unauthorized", { status: 401 });

        let body: ReqBody;
        try {
          body = (await request.json()) as ReqBody;
        } catch {
          return new Response("Invalid JSON", { status: 400 });
        }
        if (!body.conversationId || !body.documentId || !body.message?.trim()) {
          return new Response("Missing fields", { status: 400 });
        }
        if (body.message.length > 4000) {
          return new Response("Message too long", { status: 400 });
        }

        const supabase = createClient<Database>(
          process.env.SUPABASE_URL!,
          process.env.SUPABASE_PUBLISHABLE_KEY!,
          {
            global: { headers: { Authorization: `Bearer ${token}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          },
        );

        const { data: claimData, error: claimErr } = await supabase.auth.getClaims(token);
        if (claimErr || !claimData?.claims?.sub) {
          return new Response("Unauthorized", { status: 401 });
        }
        const userId = claimData.claims.sub;

        // Persist user message
        await supabase.from("messages").insert({
          conversation_id: body.conversationId,
          user_id: userId,
          role: "user",
          content: body.message,
        });

        // Load short conversation history (excluding the just-inserted user msg duplication)
        const { data: history } = await supabase
          .from("messages")
          .select("role,content")
          .eq("conversation_id", body.conversationId)
          .order("created_at", { ascending: true })
          .limit(20);

        // Embed the query
        let queryEmbedding: number[];
        try {
          const [v] = await embedText(body.message);
          queryEmbedding = v;
        } catch (e) {
          return new Response(
            `Embedding failed: ${e instanceof Error ? e.message : "unknown"}`,
            { status: 500 },
          );
        }

        // Retrieve relevant chunks
        const { data: matches, error: matchErr } = await supabase.rpc("match_document_chunks", {
          query_embedding: `[${queryEmbedding.join(",")}]` as unknown as string,
          match_document_id: body.documentId,
          match_user_id: userId,
          match_count: 6,
        });
        if (matchErr) {
          return new Response(`Retrieval failed: ${matchErr.message}`, { status: 500 });
        }

        const contextBlocks = (matches ?? []).map((m, i) => ({
          n: i + 1,
          page: m.page,
          content: m.content,
          chunkIndex: m.chunk_index,
        }));

        const contextText = contextBlocks.length
          ? contextBlocks
              .map((b) => `[${b.n}] (page ${b.page ?? "?"})\n${b.content}`)
              .join("\n\n---\n\n")
          : "(no relevant excerpts found in the document)";

        const userTurn = `Context excerpts from the document:\n\n${contextText}\n\n---\n\nUser question: ${body.message}`;

        const priorHistory = (history ?? []).slice(0, -1).map((m) => ({
          role: m.role,
          content: m.content,
        }));

        const aiRes = await chatCompletionStream([
          { role: "system", content: SYSTEM_PROMPT },
          ...priorHistory,
          { role: "user", content: userTurn },
        ]);

        if (!aiRes.ok || !aiRes.body) {
          if (aiRes.status === 429)
            return new Response("Rate limited. Please try again shortly.", { status: 429 });
          if (aiRes.status === 402)
            return new Response("AI credits exhausted. Please add credits in workspace settings.", { status: 402 });
          return new Response(`AI gateway error (${aiRes.status})`, { status: 500 });
        }

        const encoder = new TextEncoder();
        const decoder = new TextDecoder();
        const reader = aiRes.body.getReader();
        let fullText = "";

        const stream = new ReadableStream({
          async start(controller) {
            // First, emit citations meta as a single SSE event
            controller.enqueue(
              encoder.encode(
                `event: citations\ndata: ${JSON.stringify(contextBlocks.map((b) => ({ n: b.n, page: b.page, chunkIndex: b.chunkIndex, excerpt: b.content.slice(0, 240) })))}\n\n`,
              ),
            );

            let buffer = "";
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let nl;
                while ((nl = buffer.indexOf("\n")) !== -1) {
                  let line = buffer.slice(0, nl);
                  buffer = buffer.slice(nl + 1);
                  if (line.endsWith("\r")) line = line.slice(0, -1);
                  if (!line.startsWith("data: ")) continue;
                  const payload = line.slice(6).trim();
                  if (payload === "[DONE]") continue;
                  try {
                    const json = JSON.parse(payload);
                    const delta = json.choices?.[0]?.delta?.content as string | undefined;
                    if (delta) {
                      fullText += delta;
                      controller.enqueue(
                        encoder.encode(`data: ${JSON.stringify({ delta })}\n\n`),
                      );
                    }
                  } catch {
                    // partial — put back
                    buffer = line + "\n" + buffer;
                    break;
                  }
                }
              }

              // Persist assistant message with citations
              await supabase.from("messages").insert({
                conversation_id: body.conversationId,
                user_id: userId,
                role: "assistant",
                content: fullText,
                citations: contextBlocks.map((b) => ({
                  n: b.n,
                  page: b.page,
                  chunkIndex: b.chunkIndex,
                  excerpt: b.content.slice(0, 240),
                })) as never,
              });
              await supabase
                .from("conversations")
                .update({ updated_at: new Date().toISOString() })
                .eq("id", body.conversationId);

              controller.enqueue(encoder.encode(`event: done\ndata: {}\n\n`));
              controller.close();
            } catch (err) {
              controller.enqueue(
                encoder.encode(
                  `event: error\ndata: ${JSON.stringify({ message: err instanceof Error ? err.message : "stream error" })}\n\n`,
                ),
              );
              controller.close();
            }
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
          },
        });
      },
    },
  },
});