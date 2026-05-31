import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const listDocuments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase } = context;
    const { data, error } = await supabase
      .from("documents")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return { documents: data ?? [] };
  });

export const getDocument = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { id: string }) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: doc, error } = await context.supabase
      .from("documents")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { document: doc };
  });

export const deleteDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { id: string }) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: doc } = await supabase
      .from("documents")
      .select("storage_path,user_id")
      .eq("id", data.id)
      .maybeSingle();
    if (!doc || doc.user_id !== userId) throw new Error("Not found");
    await supabase.storage.from("documents").remove([doc.storage_path]);
    const { error } = await supabase.from("documents").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { success: true };
  });

/**
 * Process an uploaded PDF: extract text, chunk, embed and store.
 * File has already been uploaded to the documents storage bucket
 * at `<userId>/<uuid>.pdf` by the client.
 */
export const processDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { documentId: string }) =>
    z.object({ documentId: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { extractPdfPages, chunkPages } = await import("@/lib/pdf.server");
    const { embedText } = await import("@/lib/ai.server");

    const { data: doc, error: docErr } = await supabase
      .from("documents")
      .select("*")
      .eq("id", data.documentId)
      .maybeSingle();
    if (docErr) throw new Error(docErr.message);
    if (!doc || doc.user_id !== userId) throw new Error("Document not found");

    await supabase.from("documents").update({ status: "processing", error: null }).eq("id", doc.id);

    try {
      const { data: file, error: dlErr } = await supabase.storage
        .from("documents")
        .download(doc.storage_path);
      if (dlErr || !file) throw new Error(dlErr?.message || "Download failed");
      const bytes = new Uint8Array(await file.arrayBuffer());

      const pages = await extractPdfPages(bytes);
      const chunks = chunkPages(pages);
      if (chunks.length === 0) throw new Error("No extractable text in PDF");

      // Embed in batches to keep payloads small
      const BATCH = 32;
      const rows: Array<{
        document_id: string;
        user_id: string;
        chunk_index: number;
        page: number;
        content: string;
        embedding: string;
      }> = [];
      for (let i = 0; i < chunks.length; i += BATCH) {
        const slice = chunks.slice(i, i + BATCH);
        const vectors = await embedText(slice.map((c) => c.content));
        for (let j = 0; j < slice.length; j++) {
          rows.push({
            document_id: doc.id,
            user_id: userId,
            chunk_index: slice[j].index,
            page: slice[j].page,
            content: slice[j].content,
            // pgvector accepts string "[1,2,3]" via PostgREST
            embedding: `[${vectors[j].join(",")}]`,
          });
        }
      }

      // Insert chunks (chunked to avoid huge requests)
      for (let i = 0; i < rows.length; i += 50) {
        const { error: insErr } = await supabase
          .from("document_chunks")
          .insert(rows.slice(i, i + 50) as never);
        if (insErr) throw new Error(insErr.message);
      }

      await supabase
        .from("documents")
        .update({
          status: "ready",
          page_count: pages.length,
          chunk_count: chunks.length,
        })
        .eq("id", doc.id);

      return { success: true, pages: pages.length, chunks: chunks.length };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Processing failed";
      await supabase.from("documents").update({ status: "error", error: msg }).eq("id", doc.id);
      throw new Error(msg);
    }
  });

export const createDocumentRecord = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { filename: string; sizeBytes: number; storagePath: string }) =>
    z
      .object({
        filename: z.string().min(1).max(255),
        sizeBytes: z.number().int().min(0).max(50_000_000),
        storagePath: z.string().min(1).max(512),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: doc, error } = await supabase
      .from("documents")
      .insert({
        user_id: userId,
        filename: data.filename,
        size_bytes: data.sizeBytes,
        storage_path: data.storagePath,
        status: "pending",
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return { document: doc };
  });