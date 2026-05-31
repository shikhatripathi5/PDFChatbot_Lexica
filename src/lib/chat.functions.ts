import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const listConversations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { documentId?: string }) =>
    z.object({ documentId: z.string().uuid().optional() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    let q = context.supabase.from("conversations").select("*").order("updated_at", { ascending: false });
    if (data.documentId) q = q.eq("document_id", data.documentId);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return { conversations: rows ?? [] };
  });

export const createConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { documentId: string; title?: string }) =>
    z
      .object({
        documentId: z.string().uuid(),
        title: z.string().min(1).max(120).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: conv, error } = await supabase
      .from("conversations")
      .insert({
        user_id: userId,
        document_id: data.documentId,
        title: data.title ?? "New chat",
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return { conversation: conv };
  });

export const getMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { conversationId: string }) =>
    z.object({ conversationId: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", data.conversationId)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return { messages: rows ?? [] };
  });

export const deleteConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { id: string }) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("conversations").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { success: true };
  });