import { createFileRoute, Link } from "@tanstack/react-router";
import { Navbar } from "@/components/Navbar";
import { Button } from "@/components/ui/button";
import { FileText, MessageSquare, Search, Sparkles } from "lucide-react";

export const Route = createFileRoute("/")({ component: Index });

function Index() {
  return (
    <div className="min-h-screen" style={{ backgroundImage: "var(--gradient-mesh)" }}>
      <Navbar />
      <main className="mx-auto max-w-6xl px-6 py-24">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/50 px-4 py-1.5 text-xs text-muted-foreground backdrop-blur">
            <Sparkles className="h-3 w-3 text-primary" /> Retrieval-augmented · Grounded answers · Cited sources
          </div>
          <h1 className="text-balance text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            Chat with your PDFs.<br />
            <span className="bg-[var(--gradient-primary)] bg-clip-text text-transparent">Answers you can trust.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-balance text-lg text-muted-foreground">
            Upload a document, ask anything, and get concise answers grounded in the exact passages — every claim cited back to the page.
          </p>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="bg-[var(--gradient-primary)] text-primary-foreground shadow-[var(--shadow-glow)]">
              <Link to="/signup">Start for free</Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/login">Sign in</Link>
            </Button>
          </div>
        </div>
        <div className="mt-24 grid gap-6 md:grid-cols-3">
          {[
            { icon: FileText, title: "Upload PDFs", body: "Drag in any PDF. We extract, chunk, and index every page." },
            { icon: Search, title: "Semantic search", body: "Vector embeddings retrieve the most relevant passages per question." },
            { icon: MessageSquare, title: "Grounded chat", body: "Answers stream live with inline citations — no hallucinations." },
          ].map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-border/60 bg-card/60 p-6 backdrop-blur shadow-[var(--shadow-card)]">
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="text-lg font-semibold">{title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}