# Grounded RAG API

**Live API: [rag-system-5792.onrender.com](https://rag-system-5792.onrender.com/health)** · [health check](https://rag-system-5792.onrender.com/health) · [document list](https://rag-system-5792.onrender.com/documents)

> Hosted on Render's free plan: after 15 minutes without traffic it sleeps, so the first request can take 30–60 seconds while it wakes up.

```bash
# See which documents the live API can answer from
curl https://rag-system-5792.onrender.com/documents

# Ask a question about them (no key needed)
curl -X POST https://rag-system-5792.onrender.com/chat \
  -H "Content-Type: application/json" \
  -d '{"question": "<your question about those documents>"}'
```

A backend service that answers questions about your own documents, using **only what those documents say**, citing the exact source for every claim, and saying *"I couldn't find that"* instead of making things up.

Upload PDFs, Word files, Markdown or plain text. Then ask questions in natural language, including follow-ups like *"what about the annual plan?"*.

```json
POST /chat  { "question": "How long do I have to get a refund on the Pro plan?" }

{
  "answer": "On the Pro plan, you can request a full refund within 30 days of purchase [1]. Refunds are processed within 5 business days [1].",
  "found": true,
  "citations": [{ "n": 1, "filename": "acme-policies.md", "section": "Handbook > Refund Policy", "snippet": "Customers on the Pro plan can…" }]
}
```

Ask something the documents don't cover, and it refuses rather than guessing:

```json
{ "answer": "I couldn't find the answer to that in the documents.", "found": false, "citations": [] }
```

---

## Highlights

- **Hybrid retrieval.** Semantic vector search and BM25 keyword search run together, and their result lists are merged with **Reciprocal Rank Fusion (RRF)**. Semantic search catches paraphrases; BM25 catches exact terms, names and codes.
- **Grounded answers with citations.** The model must cite numbered sources. The **code**, not the model, decides when to refuse, so hallucinated or uncited answers never reach the user.
- **Conversational memory.** Follow-up questions are rewritten into standalone queries before searching.
- **Security built in.** Admin API keys for document changes, private chat sessions, an audit log, rate limiting, secure headers, and defenses against instructions hidden inside uploaded documents.
- **Hand-rolled pipeline.** No LangChain or LlamaIndex. Every step (parsing, chunking, retrieval, prompting) is explicit, readable and unit-tested.
- **90 unit tests** that run in under a second with no network access.

## Tech stack

| Layer | Technology |
|---|---|
| API | Node.js 22, TypeScript, Express 5 |
| LLM | Google Gemini (`@google/genai`), JSON-schema constrained output |
| Vector database | Qdrant Cloud: named dense + sparse vectors, server-side RRF fusion |
| Embeddings | Qdrant Cloud Inference (`all-MiniLM-L6-v2`, 384-dim) + `qdrant/bm25` |
| Database | MongoDB Atlas (Mongoose): documents, chat sessions, messages, audit log |
| Parsing | `pdfjs-dist` (page by page), `mammoth` (DOCX) |
| Validation and security | zod, helmet, cors, express-rate-limit, multer |
| Testing | Vitest, supertest |

---

## Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'lineColor':'#94A3B8','edgeLabelBackground':'#FFFFFF'}}}%%
flowchart LR
    C(["Client"])

    subgraph APP["Express API · src/app.ts"]
        direction TB
        MW["Security middleware<br/>helmet · CORS · rate limit · validation<br/><i>src/middleware/</i>"]
        ING["Ingestion pipeline<br/><i>src/ingestion/ingest.ts</i>"]
        CHAT["Chat pipeline<br/><i>src/chat/chatService.ts</i>"]
        MW -- "admin key" --> ING
        MW -- "session token" --> CHAT
    end

    VDB[("Vector DB<br/>dense + BM25 vectors<br/><i>src/retrieval/vectorStore.ts</i>")]
    LLM["LLM<br/>rewrite + answer<br/><i>src/llm/</i>"]
    DB[("MongoDB<br/>documents · sessions · audit<br/><i>src/db/</i>")]

    C -- "HTTP" --> MW
    ING -- "store chunks" --> VDB
    ING -- "metadata" --> DB
    CHAT -- "hybrid search + RRF" --> VDB
    CHAT -- "prompt" --> LLM
    CHAT -- "history" --> DB

    classDef client fill:#F1F5F9,stroke:#94A3B8,color:#1E293B
    classDef app fill:#EEF4FF,stroke:#8DA9E8,color:#1E293B
    classDef store fill:#ECFDF5,stroke:#7CCFA8,color:#1E293B
    classDef llm fill:#FDF4FF,stroke:#D3A1E6,color:#1E293B
    class C client
    class MW,ING,CHAT app
    class VDB,DB store
    class LLM llm
    style APP fill:#F8FAFF,stroke:#C7D7F5,color:#334155
```

The app itself is **stateless**. Everything lives in Qdrant (chunks and vectors) and MongoDB (everything else), so restarting the server never re-processes documents.

### 1. Ingestion: how a document becomes searchable

```mermaid
%%{init: {'theme':'base','themeVariables':{'lineColor':'#94A3B8','edgeLabelBackground':'#FFFFFF'}}}%%
flowchart TD
    U(["POST /documents<br/><i>src/routes/documents.ts</i>"])
    A["Rate limit → admin key → upload limits<br/><i>src/middleware/adminAuth.ts · upload.ts</i>"]
    H{"Same SHA-256<br/>already stored?<br/><i>src/ingestion/ingest.ts</i>"}
    D(["409 Conflict"])
    P["Parse by file type<br/><i>src/ingestion/parsers/</i>"]
    PDF["PDF → one segment per page<br/><i>parsers/pdf.ts</i>"]
    MD["Markdown → split at headings<br/>keeps path like 'Guide › Install'<br/><i>parsers/text.ts</i>"]
    DOCX["DOCX / TXT → full text<br/><i>parsers/docx.ts · text.ts</i>"]
    CH["Chunk: ~1000 chars, 150 overlap<br/>never across pages or sections<br/><i>src/ingestion/chunker.ts</i>"]
    UP["Upsert to Vector DB, batches of 64<br/>dense + BM25 vectors from the same text<br/><i>src/retrieval/vectorStore.ts</i>"]
    R(["Mark ready + audit entry<br/><i>src/db/documentRepository.ts · src/audit/audit.ts</i>"])
    F(["Delete partial chunks, mark failed"])

    U --> A --> H
    H -- "yes" --> D
    H -- "no" --> P
    P --> PDF & MD & DOCX
    PDF & MD & DOCX --> CH --> UP --> R
    UP -. "on error" .-> F

    classDef entry fill:#EEF4FF,stroke:#8DA9E8,color:#1E293B
    classDef step fill:#F8FAFF,stroke:#B8CBEF,color:#1E293B
    classDef decision fill:#FFF8E6,stroke:#F2C86B,color:#5B4A1E
    classDef parser fill:#F5F3FF,stroke:#BDB0F0,color:#1E293B
    classDef store fill:#ECFDF5,stroke:#7CCFA8,color:#1E293B
    classDef bad fill:#FFF1F2,stroke:#F4A3AE,color:#7F1D2D
    class U,A entry
    class P,CH step
    class H decision
    class PDF,MD,DOCX parser
    class UP,R store
    class D,F bad
```

- **Chunking** splits at the coarsest boundary that fits: paragraphs, then lines, sentences, words, and finally a hard cut for very long tokens. Consecutive chunks overlap by about 150 characters, so a fact that straddles a boundary still appears whole in one chunk.
- **Chunks never span two pages or sections**, so every citation points at one exact page or heading.
- **Section headings are embedded with the chunk text**, which gives short chunks context. The stored text stays clean.
- **Point IDs are derived from `hash(docId, chunkIndex)`**, so retrying an upload overwrites the same points instead of duplicating them.
- **Failure handling:** if indexing fails partway, the chunks already written are deleted, so search never sees half a document. Re-uploading a file whose earlier attempt failed is allowed.

### 2. Query: how a question becomes a cited answer

```mermaid
%%{init: {'theme':'base','themeVariables':{'actorBkg':'#EEF4FF','actorBorder':'#8DA9E8','actorTextColor':'#1E293B','actorLineColor':'#CBD5E1','signalColor':'#64748B','signalTextColor':'#1E293B','noteBkgColor':'#FFF8E6','noteBorderColor':'#F2C86B','noteTextColor':'#5B4A1E','sequenceNumberColor':'#FFFFFF'}}}%%
sequenceDiagram
    autonumber
    participant C as Client
    participant R as Route<br/>routes/chat.ts
    participant S as Chat service<br/>chat/chatService.ts
    participant DB as MongoDB<br/>db/chatRepository.ts
    participant L as LLM<br/>llm/answer.ts
    participant V as Vector DB<br/>retrieval/vectorStore.ts

    C->>R: question (+ sessionId, X-Session-Token)
    R->>S: validated input (zod)

    rect rgb(238, 244, 255)
    Note over S,DB: Session check · chat/sessionTokens.ts
    S->>DB: load token hash + last 6 messages
    end

    rect rgb(253, 244, 255)
    Note over S,L: Rewrite follow-up · condenseQuestion()
    S->>L: history + question
    L-->>S: standalone search query
    end

    rect rgb(236, 253, 245)
    Note over S,V: Hybrid retrieval · hybridSearch()
    S->>V: dense top 20 + BM25 top 20, fused with RRF
    V-->>S: top 6 chunks
    end

    rect rgb(253, 244, 255)
    Note over S,L: Grounded answer · generateAnswer() + llm/prompts.ts
    S->>L: numbered sources + history + question
    L-->>S: JSON {found, answer, citations}
    S->>S: validate citations, refuse in code if ungrounded
    end

    rect rgb(238, 244, 255)
    Note over S,DB: Persist the turn
    S->>DB: save question + answer
    end

    S-->>C: answer + citations (+ new session token)
```

**Why rewrite the question first?** *"What about the annual plan?"* contains nothing searchable. Rewriting it with the conversation history into *"What is the refund policy for the annual Basic plan?"* makes both semantic and keyword search work.

**Why RRF?** Semantic scores (cosine similarity) and BM25 scores are on completely different scales and can't be added directly. RRF uses only each result's **rank** in each list: `score = Σ 1 / (k + rank)`. It needs no tuning or score normalisation, and Qdrant runs it server-side in the same request as both searches.

**How grounding is enforced:**
1. The prompt numbers each source `[1]..[n]` and instructs the model to cite every claim and use nothing else.
2. Gemini must return JSON matching a schema: `{found: boolean, answer: string, citations: number[]}`.
3. The **code** then refuses if there were no search results (Gemini isn't even called), if `found` is false, or if the answer cites no valid source. Citation numbers that don't match a source are discarded.

---

## Security

| Threat | Control |
|---|---|
| Anyone could upload, delete or poison documents | Writes need an `X-Admin-Key`. Keys are named (`alice:<key>`), compared in constant time on SHA-256 digests, and the key's name is recorded as the uploader. |
| Reading someone else's chat | Each session gets a random 256-bit token, returned once. Only its hash is stored. A wrong or missing token returns **404**, so session IDs can't be probed. |
| No accountability | An audit log records uploads, deletes and failed admin logins (`GET /audit`, admin only). |
| Cost abuse (LLM and embedding spend) | Per-IP rate limits: 20 questions/min, 10 writes/min. Writes check the rate limit, then the admin key, **then** accept the file, so unauthenticated uploads are never buffered and key guessing is throttled. |
| Prompt injection via documents | Sources are wrapped in delimiters, and tags inside documents are neutralised. The prompt declares sources untrusted, and the refusal decision is made in code. |
| Bad input | zod validation, a 2,000-character question limit, a 20 MB upload cap, an extension allowlist, filename sanitising, and a 1 MB JSON body limit. |
| Leaking internals | Errors use one format, `{error: {code, message}}`. Stack traces and upstream error details are logged, never returned. |

---

## Engineering decisions worth noting

- **Storage behind small interfaces.** MongoDB access goes through repository interfaces, and Gemini through an `Llm` interface. Production code uses the real ones; tests use in-memory fakes. That is why 90 tests run with no network.
- **Sessions are created only after a successful answer.** Creating them first would leave orphaned sessions, whose token the client never received, every time Gemini or Qdrant failed.
- **Bounded LLM time limits.** The Gemini SDK's defaults (5 retries, back-off up to 60 seconds, no timeout) made requests hang for minutes when Gemini was overloaded during end-to-end testing. Now rewriting a question gets 1 attempt with a 10-second limit (falling back to the original question), and answering gets 2 attempts at 20 seconds each. The worst case is about 50 seconds before a clean `502`.
- **Startup is safe to repeat.** On boot the server validates its config, builds database indexes, marks uploads interrupted by a crash as `failed`, and creates the Qdrant collection only if it is missing. If the collection exists with a different vector size, the server refuses to start instead of silently corrupting the index.
- **Delete order.** Chunks are removed from Qdrant **before** the MongoDB record, so if one step fails the document still exists and the delete can be retried.

---

## API

**Postman:** import [`postman/rag-system.postman_collection.json`](postman/rag-system.postman_collection.json) for every request below, preconfigured for the live API. Set the `adminKey` collection variable before uploading or deleting; session IDs, tokens and document IDs are saved automatically.

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/documents` | admin key | Upload a file (`multipart/form-data`, field `file`). `201` ready · `409` duplicate · `415` bad type · `413` too large · `422` no text |
| `GET` | `/documents` | none | List documents |
| `GET` | `/documents/:id` | none | One document's status |
| `DELETE` | `/documents/:id` | admin key | Delete a document and its chunks |
| `POST` | `/chat` | session token to continue | `{question, sessionId?, docIds?}`. `201` new session, `200` continued |
| `GET` | `/sessions/:id` | session token | Chat history |
| `DELETE` | `/sessions/:id` | session token | Delete a session |
| `GET` | `/audit` | admin key | Recent audit entries |
| `GET` | `/health` | none | MongoDB and Qdrant status (`503` if either is down) |

```bash
# Upload
curl -X POST localhost:3000/documents -H "X-Admin-Key: $KEY" -F "file=@handbook.pdf"

# Ask (the response includes sessionId and a one-time sessionToken)
curl -X POST localhost:3000/chat -H "Content-Type: application/json" \
  -d '{"question": "What is the refund policy?"}'

# Follow up in the same session
curl -X POST localhost:3000/chat -H "Content-Type: application/json" \
  -H "X-Session-Token: $TOKEN" \
  -d '{"question": "And for annual plans?", "sessionId": "<id>"}'
```

---

## Running it

**Requirements:** Node 22+, a Qdrant Cloud cluster with Cloud Inference enabled, a MongoDB Atlas cluster, and a Gemini API key.

```bash
npm install
cp .env.example .env   # fill in your keys
npm run dev            # or: npm run build && npm start
npm test               # unit tests, no network needed
```

Key settings (see `.env.example`):

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | Atlas connection string |
| `QDRANT_URL`, `QDRANT_API_KEY` | Qdrant Cloud cluster |
| `DENSE_MODEL`, `DENSE_DIM` | Embedding model offered by your cluster, and its vector size |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Gemini credentials and model |
| `ADMIN_KEYS` | `name:key,name2:key2`, keys at least 16 characters (`openssl rand -base64 32`) |
| `CORS_ORIGINS` | Browser origins allowed to call the API |
| `TRUST_PROXY` | Proxy hops in front of the app, so rate limits and the audit log see real client IPs: `false` locally, `3` on Render (Cloudflare + load balancers). Verify on a new host by checking that `/audit` records your own IP |

## Project structure

```
src/
  server.ts, app.ts       startup and the Express app (dependencies injected, so tests can swap them)
  config.ts               environment validation with zod
  ingestion/              parsers (pdf, docx, md, txt), chunker, ingestion service
  retrieval/              Qdrant: collection setup, upsert, delete, hybrid RRF search
  llm/                    Gemini client, prompts, question rewriting, grounded answers
  chat/                   chat pipeline, session tokens
  db/                     Mongoose models and repositories
  middleware/, routes/    auth, rate limits, uploads, errors, HTTP routes
  audit/                  audit log
tests/                    Vitest unit and route tests, with in-memory fakes
```

## Possible next steps

- Streaming answers (server-sent events)
- A reranker over the fused top 20 results
- An evaluation set measuring retrieval hit rate and answer faithfulness
- A background queue for ingesting large files
- User accounts (JWT) with per-user document collections
