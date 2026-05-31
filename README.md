# PDFChatbot Lexica

A retrieval-augmented PDF chatbot. Upload a document, ask questions, and get streaming answers grounded in the exact passages—with inline citations back to the page.

## Features

- **PDF upload** — Drag and drop PDFs (up to 25 MB). Text is extracted, chunked, and indexed automatically.
- **Semantic search** — Vector embeddings retrieve the most relevant passages for each question.
- **Grounded chat** — Answers stream in real time with citations, reducing hallucinations.
- **User accounts** — Sign up and sign in via Supabase Auth. Each user only sees their own documents.
- **Document dashboard** — Track indexing status, open chats, and delete documents.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TanStack Router, TanStack Start, Tailwind CSS, shadcn/ui |
| Backend | TanStack Start server functions, Nitro |
| Database & Auth | Supabase (PostgreSQL + pgvector) |
| Storage | Supabase Storage (private `documents` bucket) |
| AI | Lovable AI Gateway — OpenAI embeddings, Gemini chat |

## Prerequisites

- [Bun](https://bun.sh/) (recommended) or Node.js 18+
- A [Supabase](https://supabase.com/) project with the `vector` extension enabled
- A [Lovable](https://lovable.dev/) API key for embeddings and chat

## Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/shikhatripathi5/PDFChatbot_Lexica.git
cd PDFChatbot_Lexica
```

### 2. Install dependencies

```bash
bun install
```

### 3. Set up Supabase

1. Create a new Supabase project.
2. Enable the **pgvector** extension (Database → Extensions → search for `vector`).
3. Run the SQL migrations in `supabase/migrations/` against your project (via the Supabase SQL editor or CLI).
4. Confirm the private `documents` storage bucket and RLS policies were created.

### 4. Configure environment variables

Create a `.env` file in the project root:

```env
# Supabase (client — exposed to the browser with VITE_ prefix)
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-anon-key

# Supabase (server)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_PUBLISHABLE_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# AI (server only — never expose to the client)
LOVABLE_API_KEY=your-lovable-api-key
```

### 5. Run the development server

```bash
bun run dev
```

Open the URL shown in the terminal (typically `http://localhost:5173`).

## Scripts

| Command | Description |
| --- | --- |
| `bun run dev` | Start the development server |
| `bun run build` | Build for production |
| `bun run preview` | Preview the production build |
| `bun run lint` | Run ESLint |
| `bun run format` | Format code with Prettier |

## How It Works

1. **Upload** — A PDF is stored in Supabase Storage under the user's folder.
2. **Process** — The server extracts text per page, splits it into overlapping chunks, and generates embeddings via `text-embedding-3-small`.
3. **Index** — Chunks and embeddings are saved to `document_chunks` with an HNSW vector index.
4. **Chat** — User questions are embedded, relevant chunks are retrieved via `match_document_chunks`, and Gemini streams a grounded response with citations.

## Project Structure

```
src/
├── components/       # UI components (Navbar, shadcn/ui)
├── integrations/     # Supabase client and auth middleware
├── lib/              # Server logic (PDF, AI, documents, chat)
├── routes/           # TanStack Router pages and API routes
└── styles.css        # Global styles
supabase/
└── migrations/       # Database schema and RLS policies
```

## License

This project is private. All rights reserved.
