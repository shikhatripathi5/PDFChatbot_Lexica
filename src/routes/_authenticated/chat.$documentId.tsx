import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navbar } from "@/components/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getDocument } from "@/lib/documents.functions";
import {
  listConversations,
  createConversation,
  getMessages,
  deleteConversation,
} from "@/lib/chat.functions";
import { supabase } from "@/integrations/supabase/client";
import { ArrowLeft, MessageSquare, Plus, Send, Trash2, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/chat/$documentId")({ component: ChatPage });

interface Citation {
  n: number;
  page: number | null;
  chunkIndex: number;
  excerpt: string;
}

interface UIMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
}

function ChatPage() {
  const { documentId } = useParams({ from: "/_authenticated/chat/$documentId" });
  const qc = useQueryClient();
  const docFn = useServerFn(getDocument);
  const listConvFn = useServerFn(listConversations);
  const createConvFn = useServerFn(createConversation);
  const getMsgsFn = useServerFn(getMessages);
  const delConvFn = useServerFn(deleteConversation);

  const docQ = useQuery({ queryKey: ["doc", documentId], queryFn: () => docFn({ data: { id: documentId } }) });
  const convsQ = useQuery({
    queryKey: ["convs", documentId],
    queryFn: () => listConvFn({ data: { documentId } }),
  });

  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  useEffect(() => {
    const list = convsQ.data?.conversations ?? [];
    if (!activeConvId && list.length) setActiveConvId(list[0].id);
  }, [convsQ.data, activeConvId]);

  const msgsQ = useQuery({
    queryKey: ["msgs", activeConvId],
    queryFn: () => (activeConvId ? getMsgsFn({ data: { conversationId: activeConvId } }) : Promise.resolve({ messages: [] })),
    enabled: !!activeConvId,
  });

  const [localMsgs, setLocalMsgs] = useState<UIMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const persisted: UIMessage[] = (msgsQ.data?.messages ?? []).map((m) => ({
      id: m.id,
      role: m.role as "user" | "assistant",
      content: m.content,
      citations: (m.citations as unknown as Citation[]) ?? [],
    }));
    setLocalMsgs(persisted);
  }, [msgsQ.data]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [localMsgs]);

  const newChat = async () => {
    const { conversation } = await createConvFn({ data: { documentId } });
    qc.invalidateQueries({ queryKey: ["convs", documentId] });
    setActiveConvId(conversation!.id);
    setLocalMsgs([]);
  };

  const send = async () => {
    const text = input.trim();
    if (!text || streaming) return;
    let convId = activeConvId;
    if (!convId) {
      const { conversation } = await createConvFn({ data: { documentId, title: text.slice(0, 60) } });
      convId = conversation!.id;
      setActiveConvId(convId);
      qc.invalidateQueries({ queryKey: ["convs", documentId] });
    }
    setInput("");
    setStreaming(true);
    setLocalMsgs((m) => [
      ...m,
      { id: `u-${Date.now()}`, role: "user", content: text },
      { id: `a-${Date.now()}`, role: "assistant", content: "", citations: [] },
    ]);

    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      const resp = await fetch("/api/chat/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ conversationId: convId, documentId, message: text }),
      });
      if (!resp.ok || !resp.body) {
        const errText = await resp.text();
        throw new Error(errText || `Request failed (${resp.status})`);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let currentEvent = "message";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n\n")) !== -1) {
          const raw = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          const lines = raw.split("\n");
          let data = "";
          currentEvent = "message";
          for (const l of lines) {
            if (l.startsWith("event: ")) currentEvent = l.slice(7).trim();
            else if (l.startsWith("data: ")) data += l.slice(6);
          }
          if (!data) continue;
          if (currentEvent === "citations") {
            const cites = JSON.parse(data) as Citation[];
            setLocalMsgs((m) => {
              const copy = [...m];
              const last = copy[copy.length - 1];
              if (last?.role === "assistant") last.citations = cites;
              return copy;
            });
          } else if (currentEvent === "done") {
            // final
          } else if (currentEvent === "error") {
            const j = JSON.parse(data);
            toast.error(j.message || "Stream error");
          } else {
            try {
              const j = JSON.parse(data);
              if (j.delta) {
                setLocalMsgs((m) => {
                  const copy = [...m];
                  const last = copy[copy.length - 1];
                  if (last?.role === "assistant") last.content += j.delta;
                  return copy;
                });
              }
            } catch {/* ignore */}
          }
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setStreaming(false);
      qc.invalidateQueries({ queryKey: ["msgs", convId] });
    }
  };

  const doc = docQ.data?.document;
  const convs = convsQ.data?.conversations ?? [];

  return (
    <div className="min-h-screen" style={{ backgroundImage: "var(--gradient-mesh)" }}>
      <Navbar />
      <div className="mx-auto grid h-[calc(100vh-4rem)] max-w-7xl grid-cols-1 gap-0 px-0 md:grid-cols-[280px_1fr]">
        {/* Sidebar */}
        <aside className="hidden flex-col border-r border-border/60 bg-sidebar/40 p-4 backdrop-blur md:flex">
          <Button asChild variant="ghost" size="sm" className="mb-3 justify-start">
            <Link to="/dashboard"><ArrowLeft className="mr-1 h-4 w-4" /> Library</Link>
          </Button>
          <div className="mb-4 rounded-lg border border-border/60 bg-card/60 p-3">
            <div className="flex items-center gap-2 text-sm">
              <FileText className="h-4 w-4 text-primary" />
              <span className="truncate font-medium">{doc?.filename ?? "…"}</span>
            </div>
            {doc && (
              <div className="mt-1 text-xs text-muted-foreground">
                {doc.page_count} pages · {doc.chunk_count} chunks
              </div>
            )}
          </div>
          <Button onClick={newChat} size="sm" className="mb-3 bg-[var(--gradient-primary)] text-primary-foreground">
            <Plus className="mr-1 h-4 w-4" /> New chat
          </Button>
          <div className="flex-1 space-y-1 overflow-auto">
            {convs.map((c) => (
              <button
                key={c.id}
                onClick={() => setActiveConvId(c.id)}
                className={`group flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-sm transition ${
                  activeConvId === c.id ? "bg-card text-foreground" : "text-muted-foreground hover:bg-card/60"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{c.title}</span>
                </span>
                <Trash2
                  className="h-3.5 w-3.5 shrink-0 opacity-0 transition group-hover:opacity-100 hover:text-destructive"
                  onClick={async (e) => {
                    e.stopPropagation();
                    await delConvFn({ data: { id: c.id } });
                    if (activeConvId === c.id) setActiveConvId(null);
                    qc.invalidateQueries({ queryKey: ["convs", documentId] });
                  }}
                />
              </button>
            ))}
          </div>
        </aside>

        {/* Chat */}
        <section className="flex h-full min-h-0 flex-col">
          <div ref={scrollRef} className="flex-1 overflow-auto px-6 py-8">
            <div className="mx-auto max-w-3xl space-y-6">
              {localMsgs.length === 0 && (
                <div className="rounded-2xl border border-border/60 bg-card/50 p-8 text-center">
                  <h2 className="text-xl font-semibold">Ask anything about this document</h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Answers are grounded in the indexed passages and cite the page they came from.
                  </p>
                </div>
              )}
              {localMsgs.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      m.role === "user"
                        ? "bg-[var(--gradient-primary)] text-primary-foreground"
                        : "border border-border/60 bg-card/70 text-foreground"
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{m.content || (streaming ? "…" : "")}</div>
                    {m.role === "assistant" && m.citations && m.citations.length > 0 && (
                      <div className="mt-3 border-t border-border/60 pt-3">
                        <div className="mb-2 text-xs font-medium text-muted-foreground">Sources</div>
                        <div className="space-y-1.5">
                          {m.citations.map((c) => (
                            <div key={c.n} className="rounded-md bg-muted/60 p-2 text-xs">
                              <span className="font-semibold text-primary">[{c.n}]</span>{" "}
                              <span className="text-muted-foreground">page {c.page ?? "?"} · </span>
                              <span>{c.excerpt}…</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="border-t border-border/60 bg-background/70 px-6 py-4 backdrop-blur">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
              className="mx-auto flex max-w-3xl items-center gap-2"
            >
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask a question about this PDF…"
                disabled={streaming}
                className="h-11"
              />
              <Button
                type="submit"
                disabled={streaming || !input.trim()}
                className="h-11 bg-[var(--gradient-primary)] text-primary-foreground"
              >
                {streaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}