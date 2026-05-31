import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Navbar } from "@/components/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  listDocuments,
  createDocumentRecord,
  processDocument,
  deleteDocument,
} from "@/lib/documents.functions";
import { toast } from "sonner";
import { FileText, Loader2, Trash2, Upload, MessageSquare, CheckCircle2, AlertCircle } from "lucide-react";

export const Route = createFileRoute("/_authenticated/dashboard")({ component: Dashboard });

function Dashboard() {
  const router = useRouter();
  const qc = useQueryClient();
  const listFn = useServerFn(listDocuments);
  const createFn = useServerFn(createDocumentRecord);
  const processFn = useServerFn(processDocument);
  const deleteFn = useServerFn(deleteDocument);

  const docsQ = useQuery({
    queryKey: ["documents"],
    queryFn: () => listFn(),
    refetchInterval: (q) => {
      const docs = (q.state.data as { documents: Array<{ status: string }> } | undefined)?.documents ?? [];
      return docs.some((d) => d.status === "processing" || d.status === "pending") ? 2000 : false;
    },
  });

  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);

  const onUpload = async (file: File) => {
    if (file.size > 25 * 1024 * 1024) return toast.error("Max file size is 25 MB");
    if (!file.name.toLowerCase().endsWith(".pdf")) return toast.error("PDF files only");
    setUploading(true);
    setProgress(10);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess.session?.user.id;
      if (!uid) throw new Error("Not signed in");
      const path = `${uid}/${crypto.randomUUID()}.pdf`;
      const { error: upErr } = await supabase.storage.from("documents").upload(path, file, {
        contentType: "application/pdf",
      });
      if (upErr) throw upErr;
      setProgress(45);
      const { document } = await createFn({
        data: { filename: file.name, sizeBytes: file.size, storagePath: path },
      });
      setProgress(60);
      toast.success("Indexing your document…");
      qc.invalidateQueries({ queryKey: ["documents"] });
      // Fire and forget processing (foreground for now)
      processFn({ data: { documentId: document!.id } })
        .then(() => {
          toast.success("Document ready!");
          qc.invalidateQueries({ queryKey: ["documents"] });
        })
        .catch((e) => toast.error(e instanceof Error ? e.message : "Processing failed"));
      setProgress(100);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
      setTimeout(() => setProgress(0), 800);
    }
  };

  const delMut = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Deleted");
      qc.invalidateQueries({ queryKey: ["documents"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Delete failed"),
  });

  const docs = docsQ.data?.documents ?? [];

  return (
    <div className="min-h-screen" style={{ backgroundImage: "var(--gradient-mesh)" }}>
      <Navbar />
      <main className="mx-auto max-w-6xl px-6 py-10">
        <div className="mb-8 flex items-end justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Your library</h1>
            <p className="mt-1 text-sm text-muted-foreground">Upload PDFs and start asking questions.</p>
          </div>
        </div>

        <label className="group block cursor-pointer rounded-2xl border-2 border-dashed border-border bg-card/40 p-10 text-center transition hover:border-primary hover:bg-card/70">
          <input
            type="file"
            accept="application/pdf"
            className="hidden"
            disabled={uploading}
            onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])}
          />
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/15 text-primary">
            {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
          </div>
          <div className="text-base font-medium">
            {uploading ? `Uploading… ${progress}%` : "Drop a PDF here or click to upload"}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">Up to 25 MB · text-based PDFs</div>
          {uploading && (
            <div className="mx-auto mt-4 h-1.5 max-w-xs overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-[var(--gradient-primary)] transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}
        </label>

        <div className="mt-10 space-y-3">
          {docsQ.isLoading && <div className="text-sm text-muted-foreground">Loading…</div>}
          {!docsQ.isLoading && docs.length === 0 && (
            <div className="rounded-xl border border-border/60 bg-card/40 p-8 text-center text-sm text-muted-foreground">
              No documents yet. Upload your first PDF above.
            </div>
          )}
          {docs.map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between rounded-xl border border-border/60 bg-card/60 p-4 backdrop-blur transition hover:border-primary/40"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="truncate font-medium">{d.filename}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <StatusBadge status={d.status} />
                    {d.status === "ready" && (
                      <span>
                        {d.page_count} pages · {d.chunk_count} chunks
                      </span>
                    )}
                    {d.status === "error" && d.error && <span className="text-destructive">{d.error}</span>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {d.status === "ready" && (
                  <Button asChild size="sm" className="bg-[var(--gradient-primary)] text-primary-foreground">
                    <Link to="/chat/$documentId" params={{ documentId: d.id }}>
                      <MessageSquare className="mr-1 h-4 w-4" /> Chat
                    </Link>
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => confirm(`Delete ${d.filename}?`) && delMut.mutate(d.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
    pending: { label: "Queued", cls: "text-muted-foreground", icon: <Loader2 className="h-3 w-3 animate-spin" /> },
    processing: { label: "Indexing", cls: "text-primary", icon: <Loader2 className="h-3 w-3 animate-spin" /> },
    ready: { label: "Ready", cls: "text-accent", icon: <CheckCircle2 className="h-3 w-3" /> },
    error: { label: "Error", cls: "text-destructive", icon: <AlertCircle className="h-3 w-3" /> },
  };
  const s = map[status] ?? map.pending;
  return (
    <span className={`inline-flex items-center gap-1 ${s.cls}`}>
      {s.icon} {s.label}
    </span>
  );
}