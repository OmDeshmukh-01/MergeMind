# MergeMind — Comprehensive System Architecture, Business Logic & Technical Specification Report

---

## 1. Executive Summary

**MergeMind** is an enterprise-grade, autonomous AI Pull Request (PR) Review and Repository Intelligence Platform. It bridges the critical divide between standard, context-blind LLM code assistants and complex, multi-dependency software repositories.

Traditional AI review tools operate on isolated diff snippets, suffering from severe context truncation and hallucinations that introduce regression bugs or violate architectural boundaries. MergeMind solves this by synthesizing two core operational pillars:
1. **The Codebase Brain (Structural Knowledge Graph & Vector RAG):** Constructs a deterministic, graph-based representation of the codebase using Abstract Syntax Tree (AST) parsing into **Neo4j** (tracking repositories, directories, files, classes, methods, endpoints, and dependency call-graphs) combined with dense vector semantic search over technical documentation (PDFs, Markdown) powered by **Sentence Transformers** (`all-MiniLM-L6-v2`) and Neo4j Vector Indexes.
2. **Autonomous Agent Orchestration (LangGraph & Ollama/Qwen):** A stateful, multi-step agentic review engine that intercepts real-time GitHub webhook events or on-demand user triggers, calculates blast radius impact, injects business logic constraints, performs semantic bug analysis, generates concrete code patches, and autonomously routes PRs for auto-merging or required administrative sign-off.

---

## 2. High-Level System Architecture

MergeMind is structured as a decoupled, multi-tier system composed of a modern responsive frontend, a high-throughput asynchronous backend, a hybrid database persistence layer, and background agent workers.

```mermaid
graph TB
    subgraph Client_Layer ["Client & Interface Layer (React 19 / Vite / TailwindCSS)"]
        UI_Auth["Authentication (JWT / Guest Routes)"]
        UI_Dash["Dashboard & Metric Polling"]
        UI_Setup["Repository Setup & Token Config"]
        UI_PR_List["Pull Request Explorer & Filtering"]
        UI_PR_Detail["PR Workspace (Diff, Issues, Fix Generator, Live Merge)"]
        UI_RAG["Documentation Uploader (PDF / MD)"]
        UI_Arch["Architecture Knowledge Graph View"]
    end

    subgraph API_Layer ["API Gateway & Routing Layer (FastAPI / Uvicorn)"]
        Router_Auth["/api/auth (Register, Login, Me)"]
        Router_Brain["/api/brain (Index, Status, Dashboard, RAG Upload)"]
        Router_PRs["/api/prs (List, Detail, Analyze, Merge, Comment)"]
        Router_Hooks["/api/webhooks/github (HMAC-SHA256 Auth, Event Routing)"]
        Security_Layer["Security Core (Bcrypt, JWT HS256, HMAC Verification)"]
    end

    subgraph Processing_Layer ["Processing & Orchestration Layer"]
        Pipeline_Scan["Repository Manager & AST Scanner (GitPython, ast)"]
        Updater_Incr["Incremental Updater (GitHub API Diffs, Selective Node Upsert)"]
        Pipeline_RAG["RAG Ingestion Pipeline (PyPDFLoader, MarkdownHeaderSplitter)"]
        Agent_Orch["LangGraph PR Orchestrator (StateGraph)"]
        LLM_Engine["Local / Hosted LLM (ChatOllama - Qwen2.5:7b)"]
        Embedding_Model["SentenceTransformer (all-MiniLM-L6-v2, 384-dim)"]
    end

    subgraph Persistence_Layer ["Multi-Model Persistence Layer"]
        SQLite_DB[("SQLite (mergemind.db) - User Accounts, Credentials")]
        Neo4j_Graph[("Neo4j 5.23 Graph Database - Code Entities, AST, PRs")]
        Neo4j_Vector[("Neo4j Vector Index - DocumentChunk 384d Cosine Index")]
    end

    subgraph External_Services ["External Platforms"]
        GitHub_Platform["GitHub API & Webhook Dispatcher"]
    end

    %% Client to API
    UI_Auth --> Router_Auth
    UI_Setup --> Router_Brain
    UI_Dash --> Router_Brain
    UI_PR_List --> Router_PRs
    UI_PR_Detail --> Router_PRs
    UI_RAG --> Router_Brain

    %% API to Internal Components
    Router_Auth --> Security_Layer --> SQLite_DB
    Router_Brain --> Pipeline_Scan
    Router_Brain --> Pipeline_RAG
    Router_PRs --> Agent_Orch
    Router_PRs --> GitHub_Platform
    Router_Hooks --> Security_Layer
    Router_Hooks --> Updater_Incr
    Router_Hooks --> Agent_Orch

    %% Ingestion & Parsers to Graph
    Pipeline_Scan --> Neo4j_Graph
    Updater_Incr --> Neo4j_Graph
    Pipeline_RAG --> Embedding_Model --> Neo4j_Graph
    Pipeline_RAG --> Neo4j_Vector

    %% Agent Flow
    Agent_Orch --> Neo4j_Graph
    Agent_Orch --> Neo4j_Vector
    Agent_Orch --> LLM_Engine
    Agent_Orch --> GitHub_Platform

    %% Webhook incoming
    GitHub_Platform -- "Webhook Events (push, pull_request)" --> Router_Hooks
```

---

## 3. Data Models & Knowledge Graph Ontology

MergeMind separates relational user authorization from the high-dimensional code entity graph and document vector embeddings.

### 3.1 Relational Schema (SQLite)
Managed via SQLAlchemy in `backend/app/models/user.py`:
* **Table: `users`**
  * `id` (INTEGER, Primary Key, Auto-increment)
  * `username` (VARCHAR, Unique, Indexed, Non-null)
  * `email` (VARCHAR, Unique, Indexed, Non-null)
  * `hashed_password` (VARCHAR, Bcrypt salted hash)
  * `created_at` (DATETIME, Server default `func.now()`)

### 3.2 Neo4j Graph Ontology & Relationships
The Codebase Brain model represents the codebase structural hierarchy, runtime contracts, and pull request events as first-class graph elements:

```mermaid
erDiagram
    Repository ||--o{ Directory : CONTAINS
    Repository ||--o{ File : CONTAINS
    Directory ||--o{ Directory : CONTAINS
    Directory ||--o{ File : CONTAINS
    File ||--o{ Class : DEFINES
    File ||--o{ Function : DEFINES
    File ||--o{ Module : IMPORTS
    Class ||--o{ Function : HAS_METHOD
    Class ||--o{ Class : INHERITS
    Function ||--o{ Function : CALLS
    Endpoint ||--|| Function : IMPLEMENTED_BY
    PullRequest ||--|| Repository : TARGETS
    PullRequest ||--o{ File : MODIFIES
    Document ||--|| Project : BELONGS_TO
    Document ||--o{ DocumentChunk : HAS_CHUNK

    Repository {
        string id PK "repo:{owner}/{repo}"
        string name
        string github_url
        int indexed_at
        string status
    }
    Directory {
        string id PK "dir:{repo_id}:{path}"
        string path
        string name
        string repository_id
    }
    File {
        string id PK "file:{repo_id}:{path}"
        string path
        string language
        int size_bytes
        int line_count
        string hash
    }
    Class {
        string id PK "class:{repo_id}:{path}:{name}"
        string name
        int start_line
        int end_line
        string docstring
    }
    Function {
        string id PK "function:{repo_id}:{path}:{name}"
        string name
        bool is_async
        int start_line
        int end_line
        string docstring
    }
    Endpoint {
        string id PK "endpoint:{repo_id}:{method}:{path}"
        string method
        string path
        string framework
    }
    PullRequest {
        string id PK "pr:{repo_full_name}:{number}"
        int pr_number
        string title
        string author
        string status "OPEN, MERGED, CLOSED"
        string agent_priority "HIGH, LOW"
        string agent_priority_reason
        bool agent_has_errors
        list agent_issues
        list agent_fix_steps
        string agent_fix_code
        string agent_fix
        string agent_status "READY_TO_MERGE, PENDING_APPROVAL, MERGED"
        int created_at
    }
    Document {
        string id PK "UUID"
        string filename
        string project_name
        string doc_type "pdf, markdown"
        int created_at
    }
    DocumentChunk {
        string id PK "{doc_id}_chunk_{i}"
        string text
        string header
        int chunk_index
        list embedding "384-dimensional float vector"
    }
```

---

## 4. End-to-End System Flows

### Flow 1: Repository Onboarding & Initial AST Codebase Brain Ingestion
Triggered when a user connects a GitHub repository via `ProjectSetupPage.jsx`.

```mermaid
sequenceDiagram
    autonumber
    actor Developer
    participant UI as React Frontend (/setup)
    participant API as FastAPI (/api/brain/index)
    participant Mgr as RepositoryManager
    participant Git as GitHub / Git CLI
    participant Scanner as RepositoryScanner
    participant Parser as PythonASTParser
    participant Graph as Neo4j Database

    Developer->>UI: Enter GitHub Token & Select Repository
    UI->>API: POST /api/brain/index {project_name, repo_url, token}
    API->>API: Store token & trigger background indexing job
    API-->>UI: Return 200 {job_id, status: "queued"}
    UI->>UI: Poll /api/brain/status/latest every 3s

    par Background Pipeline Thread
        API->>Mgr: process_repository(repo_url, token)
        Mgr->>Git: Clone repository into ./data/repos/{owner}_{repo}_{uuid}
        Mgr-->>API: local_path & repository metadata
        API->>Graph: MERGE (r:Repository {id, name, github_url})
        API->>Scanner: scan(local_path)
        Scanner-->>API: Directories list & Files list
        
        loop Each Directory
            API->>Graph: MERGE (d:Directory) & [:CONTAINS]
        end

        loop Each File
            API->>Graph: MERGE (f:File) & [:CONTAINS]
            opt If Python (.py)
                API->>Parser: parse(source_code)
                Parser-->>API: Classes, Functions, Decorators, Imports, Calls
                API->>Graph: MERGE (:Class), (:Function), (:Endpoint)
                API->>Graph: Link [:DEFINES], [:HAS_METHOD], [:IMPLEMENTED_BY]
            end
        end
        API->>API: Set job status to COMPLETED (100%)
    end

    UI->>UI: Detection of COMPLETED -> Redirect to /dashboard
```

---

### Flow 2: Real-Time GitHub Webhook Event Synchronization
Triggered whenever GitHub dispatches a `pull_request` or `push` webhook payload.

```mermaid
sequenceDiagram
    autonumber
    participant GH as GitHub Webhook Dispatcher
    participant HookAPI as /api/webhooks/github
    participant Sec as Security Core
    participant PRHandler as pr_handlers.py
    participant Incr as incremental_updater.py
    participant Graph as Neo4j Database
    participant Agent as LangGraph Orchestrator

    GH->>HookAPI: POST payload (Headers: X-Hub-Signature-256, X-GitHub-Event)
    HookAPI->>Sec: verify_github_signature(raw_body, header_sig)
    
    alt Signature Invalid
        Sec-->>HookAPI: Raise 401 Unauthorized
        HookAPI-->>GH: 401 Signature mismatch
    else Signature Verified
        Sec-->>HookAPI: Signature Validated
    end

    alt Event == "pull_request"
        alt Action == "opened" or "synchronize"
            HookAPI->>PRHandler: handle_pr_opened / handle_pr_synchronize
            PRHandler->>Graph: MERGE (pr:PullRequest {id, title, author, status: 'OPEN'})
            PRHandler->>Graph: MERGE (pr)-[:TARGETS]->(r:Repository)
            PRHandler-->>HookAPI: 200 Accepted (job launched in thread)
            HookAPI-->>GH: 200 OK

            par Async Thread
                PRHandler->>Incr: process_changed_files(repo_id, changed_files)
                Incr->>GH: Fetch diff & changed file patches
                loop For Each Changed File
                    Incr->>Graph: Link (pr)-[:MODIFIES]->(f:File)
                    Incr->>Incr: Re-parse modified Python AST
                    Incr->>Graph: Upsert Class, Function, Endpoint nodes
                end
                PRHandler->>Agent: run_agent_for_pr(repo_full_name, pr_number, token)
            end

        else Action == "closed"
            HookAPI->>PRHandler: handle_pr_closed
            PRHandler->>Graph: UPDATE (pr:PullRequest SET status = 'MERGED' | 'CLOSED')
            HookAPI-->>GH: 200 OK
        end

    else Event == "push" (default branch)
        HookAPI->>Graph: Trigger re-index background pipeline
        HookAPI-->>GH: 200 OK
    end
```

---

### Flow 3: Multimodal Documentation Ingestion (PDF & Markdown RAG Pipeline)
Enriches the Codebase Brain with external architecture diagrams, user guides, or company coding standards uploaded via `AddDocPage.jsx`.

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Repository Maintainer
    participant UI as React Frontend (/dashboard/add-doc)
    participant API as /api/brain/upload-pdf
    participant Proc as pdf_processor.py
    participant Splitter as Text Splitter (Recursive / MarkdownHeader)
    participant ST as SentenceTransformer (all-MiniLM-L6-v2)
    participant Neo as Neo4j Vector Store

    Admin->>UI: Selects & uploads (.pdf or .md)
    UI->>API: POST /api/brain/upload-pdf (multipart/form-data)
    
    alt File is .pdf
        API->>Proc: process_pdf(file, project_name)
        Proc->>Proc: PyPDFLoader loads pages
        Proc->>Splitter: RecursiveCharacterTextSplitter (chunk_size=1000, overlap=150)
    else File is .md
        API->>Proc: process_markdown(file, project_name)
        Proc->>Splitter: MarkdownHeaderTextSplitter (H1, H2, H3 hierarchy)
        Proc->>Splitter: Secondary chunking for oversized sections
    end

    Proc->>Neo: MERGE (d:Document {id, filename, project_name})
    
    loop Each Generated Text Chunk
        Proc->>ST: encode(chunk_text) -> 384-dim vector
        ST-->>Proc: embedding vector
        Proc->>Neo: CREATE (c:DocumentChunk {id, text, header, embedding})
        Proc->>Neo: CREATE (d)-[:HAS_CHUNK]->(c)
    end

    Proc->>Neo: CREATE VECTOR INDEX document_chunk_index IF NOT EXISTS
    Proc-->>API: {status: "success", chunks_processed: N, doc_id: UUID}
    API-->>UI: 200 OK (Render success card)
```

---

### Flow 4: Autonomous LangGraph PR Review & Decision Orchestration
The brain of the agent review system in `backend/app/agent/orchestrator.py`.

```mermaid
flowchart TD
    Start([Trigger: PR Opened / Synchronize / On-Demand UI Analyze]) --> FetchContext["Node: fetch_pr_context"]
    
    subgraph Context_Assembly ["Context Assembly (Hybrid)"]
        FetchContext --> GH_Fetch["1. Fetch Git Commits & Raw File Patches (PyGithub)"]
        FetchContext --> Graph_Fetch["2. Query Blast Radius (Neo4j Inbound Dependent Count)"]
        FetchContext --> RAG_Fetch["3. Vector Query Neo4j (Cosine Top-3 Document Chunks)"]
    end

    GH_Fetch & Graph_Fetch & RAG_Fetch --> CombineState["Consolidate into PRState"]
    CombineState --> AnalyzeNode["Node: analyze_pr (ChatOllama / Qwen2.5:7b)"]

    subgraph LLM_Reasoning ["LLM Evaluation & Code Generation"]
        AnalyzeNode --> Prompt["Construct System Prompt with Code Diff, Blast Radius & RAG Docs"]
        Prompt --> Structured_JSON["Force Strict JSON Output Schema"]
        Structured_JSON --> ParsedOutput["Extract priority, priority_reason, has_errors, issues, fix_steps, fix_code, fix_suggestion"]
    end

    ParsedOutput --> RouteNode["Node: route_pr"]

    subgraph Decision_Routing ["Decision Matrix"]
        RouteNode --> CondCheck{Evaluation Rules}
        CondCheck -- "has_errors == true" --> DecisionRequire1["decision = 'REQUIRE_APPROVAL'"]
        CondCheck -- "priority == 'HIGH'" --> DecisionRequire2["decision = 'REQUIRE_APPROVAL'"]
        CondCheck -- "has_errors == false AND priority == 'LOW'" --> DecisionMerge["decision = 'AUTO_MERGE'"]
    end

    DecisionRequire1 & DecisionRequire2 & DecisionMerge --> ExecuteNode["Node: execute_decision"]

    subgraph Action_Execution ["Execution & State Persistence"]
        ExecuteNode --> CheckAutoMerge{decision == 'AUTO_MERGE'?}
        CheckAutoMerge -- Yes --> CallGHMerge["Call GitHub API: pr.merge()"]
        CallGHMerge --> MarkMerged["status = 'MERGED'"]
        CheckAutoMerge -- No --> MarkPending["status = 'PENDING_APPROVAL' or 'READY_TO_MERGE'"]
        MarkMerged & MarkPending --> PersistNeo4j["Persist Agent Results in Neo4j (agent_priority, agent_issues, agent_fix, status)"]
    end

    PersistNeo4j --> EndNode([Review Completed — Updated in MergeMind Dashboard])
```

---

### Flow 5: Interactive PR Management, On-Demand Review & Direct Merging
Demonstrates the developer experience within `frontend/src/pages/PRDetailPage.jsx`.

```mermaid
sequenceDiagram
    autonumber
    actor Reviewer as Lead Developer / Reviewer
    participant UI as PRDetailPage.jsx
    participant API as /api/prs/{prNumber}
    participant Agent as LangGraph Orchestrator
    participant GH as GitHub Platform

    Reviewer->>UI: Navigates to PR Details (/dashboard/pr/42)
    UI->>API: GET /api/prs/42?repo_url=...
    API-->>UI: Complete PR payload (diff, commits, agent review, blast radius)
    UI->>UI: Render Overview, Changes Diff, Commits, and Agent Analysis tabs

    opt On-Demand Re-Analysis
        Reviewer->>UI: Clicks "Run Agent Review"
        UI->>API: POST /api/prs/42/analyze {repo_url, sync: true}
        API->>Agent: run_agent_for_pr(...)
        Agent-->>API: Analysis finished & saved to Neo4j
        API-->>UI: 200 Completed
        UI->>UI: Refresh state & display issues, steps, and proposed code fix
    end

    opt Post Feedback to GitHub
        Reviewer->>UI: Clicks "Use Fix as Comment" -> Edits comment box
        Reviewer->>UI: Clicks "Post to GitHub"
        UI->>API: POST /api/prs/42/comment {comment, repo_url}
        API->>GH: pr.create_issue_comment(...)
        API-->>UI: 200 Comment Posted
    end

    opt Merge PR
        Reviewer->>UI: Clicks "Approve & Merge PR"
        UI->>API: POST /api/prs/42/merge {commit_message, repo_url}
        API->>GH: pr.merge(...)
        API->>API: Update Neo4j pr.status = 'MERGED'
        API-->>UI: 200 Merged successfully (commit SHA)
        UI->>UI: Badge updates to Purple 'Merged'
    end
```

---

## 5. Core Business Logic & Algorithmic Rules

### 5.1 AST Parsing & Entity Extraction Algorithm (`python_parser.py`)
1. **Tree Generation:** Source code is passed into Python's native `ast.parse(source_code)`. Syntax errors are caught gracefully and flagged on the file node.
2. **Parent Pointer Injection:** Standard AST nodes lack parent references. A pre-pass assigns `child.parent = node` across the tree to enable accurate context deduction.
3. **Class Extraction:** Captures class name, start line, end line, docstrings, and base classes (inheritance).
4. **Function & Method Differentiation:** Inspects AST `FunctionDef` and `AsyncFunctionDef`. If `node.parent` is a `ClassDef`, the entity is flagged as `is_method=True` with `class_name` reference; otherwise, it is cataloged as a top-level function.
5. **FastAPI Route / Endpoint Extraction:** Checks decorator nodes. If decorator matches `@router.<method>` or `@app.<method>` (e.g., `get`, `post`, `put`, `delete`), an `Endpoint` node is extracted with HTTP verb, URL path, and linked to the implementing function via `[:IMPLEMENTED_BY]`.

### 5.2 Blast Radius & Impact Analysis Algorithm
Before feeding code changes to the LLM, MergeMind evaluates systemic risk using the Neo4j graph:
$$\text{Blast Radius}(F) = \sum_{f \in \text{ChangedFiles}} |\{other \mid (other)-[:\text{DEPENDS\_ON}] \to (f)\}|$$
* For each modified file in the PR, the system counts all incoming dependency relationships:
  ```cypher
  MATCH (f:File {id: $file_id})<-[:DEPENDS_ON]-(other)
  RETURN count(other) as dep_count
  ```
* High blast radius (files with heavy dependents like core utilities or authentication providers) escalates review priority to `HIGH`.

### 5.3 Vector Similarity Retrieval (Document RAG)
* Query text is derived from the modified filenames and semantic context.
* Transformed into a 384-dimensional vector using `SentenceTransformer('all-MiniLM-L6-v2')`.
* Executed via Neo4j vector cosine distance search:
  ```cypher
  CALL db.index.vector.queryNodes('document_chunk_index', 3, $emb)
  YIELD node, score
  RETURN node.text AS text, score
  ```
* Top-scoring documentation chunks are injected into the agent's prompt to ensure proposed code respects internal engineering standards.

### 5.4 Agent Review & Routing Decision Table
The LangGraph `route_pr` node evaluates the LLM analysis against deterministic safety gates:

| `has_errors` | `priority` | Blast Radius / Business Risk | Autonomous Action (`decision`) | System Status (`agent_status`) |
| :---: | :---: | :---: | :---: | :---: |
| **True** | ANY | Any syntax error, logic bug, security flaw | `REQUIRE_APPROVAL` | `PENDING_APPROVAL` |
| **False** | `HIGH` | High dependent count or critical doc touch | `REQUIRE_APPROVAL` | `PENDING_APPROVAL` |
| **False** | `LOW` | Isolated diff, low dependents, valid logic | `AUTO_MERGE` | `MERGED` (via GitHub API) |

> [!NOTE]
> **Safety Guarantee:** Automated comments are **never** posted blindly to GitHub by the agent. All generated reviews, bug lists, step-by-step instructions, and proposed code snippets are staged in MergeMind's UI for human maintainer oversight.

### 5.5 Security & Integrity Architecture
* **HMAC-SHA256 Webhook Verification:** Uses `hmac.compare_digest` with constant-time comparison on the raw request byte stream against `GITHUB_WEBHOOK_SECRET` to prevent timing attacks and payload forgery.
* **Authentication Tokens:** Passwords hashed with bcrypt (`gensalt()`). Sessions managed via standard JWT bearer tokens (`HS256`, 7-day expiration).
* **Token Isolation:** GitHub Personal Access Tokens (PAT) can be configured via environment or per-indexing session in memory, ensuring repository cloning and API operations stay scoped.

---

## 6. Technology Stack by Feature & Component

| Component / Feature | Technology / Library | Version / Model | Purpose / Justification |
| :--- | :--- | :--- | :--- |
| **Frontend Framework** | React | 19.2.8 | Declarative UI rendering, fast virtual DOM, hooks-driven state |
| **Frontend Tooling** | Vite | 8.2.0 | Next-generation fast frontend bundler & HMR dev server |
| **UI Styling** | TailwindCSS + PostCSS | 4.3.3 | Utility-first responsive design, dark mode theme support |
| **Frontend Routing** | React Router DOM | 7.18.3 | Nested dashboard routes, guest/protected route guards |
| **Icons & Visuals** | Lucide React | 1.52.0 | Consistent iconography across review tabs and dashboard |
| **Client HTTP Communication** | Axios | 1.20.0 | Async API requests, bearer token header interceptors |
| **Linter / Formatter** | Oxlint | 1.75.0 | High-performance Rust-based JavaScript linting |
| **Backend Framework** | FastAPI | >= 0.100.0 | Asynchronous, OpenAPI-compliant high-speed Python web server |
| **ASGI Server** | Uvicorn | >= 0.23.0 | Asynchronous event-loop server for FastAPI |
| **Data Validation** | Pydantic v2 | >= 2.0.0 | Strict request/response parsing and schema validation |
| **Configuration Management** | pydantic-settings | >= 2.0.0 | Environment variable loading from `.env` |
| **Relational ORM** | SQLAlchemy | >= 2.0.0 | Object Relational Mapping for user management |
| **Relational Storage** | SQLite | 3.x (`mergemind.db`) | Lightweight, zero-config relational store for user credentials |
| **Password Hashing** | Passlib & Bcrypt | 1.7.4 | Cryptographically secure salting and hashing of passwords |
| **JWT Tokens** | python-jose | 3.3.0 | HS256 JWT encoding, decoding, and bearer token verification |
| **Graph Database** | Neo4j Community | 5.23 | Native graph database storing codebase AST and relationships |
| **Graph Driver** | neo4j Python driver | >= 5.11.0 | Bolt protocol client connection pool for Neo4j Cypher queries |
| **Graph Containerization** | Docker & Docker Compose | 3.8 spec | Automated local container provisioning for Neo4j service |
| **AST Parser** | Python `ast` module | Standard Library | Deterministic syntax tree extraction without third-party parser lag |
| **Git Operations** | GitPython | >= 3.1.32 | Local cloning and branch inspection |
| **GitHub API Client** | PyGithub | >= 2.1.1 | REST API communication for PR diffs, commits, comments, merges |
| **Agentic Workflow Framework** | LangGraph | Latest | StateGraph state machine orchestration for PR review pipeline |
| **LLM Inference** | ChatOllama | Latest | Local, privacy-conscious model inference via Ollama server |
| **Language Model** | Qwen 2.5 (7B) | `qwen2.5:7b` | High-reasoning code analysis, JSON generation, bug fixing |
| **Embedding Model** | Sentence Transformers | `all-MiniLM-L6-v2` | 384-dimensional dense text embeddings for documentation RAG |
| **Document Loaders** | PyPDFLoader & LangChain | Community | Parsing structured text from uploaded PDF architecture specs |
| **Text Chunking** | LangChain Text Splitters | Community | Recursive and Markdown Header chunkers for semantic cohesion |
| **Vector Search Index** | Neo4j Vector Index | 5.x Native | Cosine similarity indexing over 384-dim chunk embeddings |

---

## 7. Exhaustive File-by-File Breakdown & Use Cases

### 7.1 Root & Configuration Files
* [docker-compose.yml](file:///Users/omdeshmukh/Desktop/MergeMind/docker-compose.yml):
  * **Use Case:** Provisions the local containerized Neo4j database (version 5.23) on ports `7474` (HTTP Browser) and `7687` (Bolt protocol). Configures persistent storage volumes (`neo4j_data`, `neo4j_logs`, `neo4j_plugins`) and sets default authentication credentials (`neo4j/mergemindpassword123`).
* [.gitignore](file:///Users/omdeshmukh/Desktop/MergeMind/.gitignore):
  * **Use Case:** Prevents tracking of local development artifacts, virtual environments (`venv/`), SQLite database files (`*.db`), cloned repository directories (`./data/repos/`), node modules, logs, and sensitive `.env` files.
* [PROJECT_REPORT.md](file:///Users/omdeshmukh/Desktop/MergeMind/PROJECT_REPORT.md):
  * **Use Case:** High-level project documentation capturing system goals, historical milestones, and architecture overview.

---

### 7.2 Backend Configuration & Entrypoint (`backend/`)
* [backend/requirements.txt](file:///Users/omdeshmukh/Desktop/MergeMind/backend/requirements.txt):
  * **Use Case:** Defines all direct Python package dependencies required by the backend, including FastAPI, Uvicorn, Neo4j driver, PyGithub, GitPython, SQLAlchemy, Passlib, python-jose, and Pydantic.
* [backend/.env](file:///Users/omdeshmukh/Desktop/MergeMind/backend/.env):
  * **Use Case:** Stores runtime environment secrets and credentials (Neo4j Bolt URI and credentials, GitHub Webhook Secret, GitHub Personal Access Token, JWT Secret key, and Webhook public tunnel base URL).
* [backend/app/main.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/main.py):
  * **Use Case:** FastAPI application entrypoint. Initializes the application, configures CORS middleware for frontend communication, triggers SQLite database table creation (`Base.metadata.create_all`), registers API routers (`auth`, `brain`, `webhooks`, `prs`), and exposes the `/health` endpoint.
* [backend/app/database.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/database.py):
  * **Use Case:** Configures the SQLite relational database connection using SQLAlchemy. Resolves the database path to `backend/data/mergemind.db`, initializes `engine` with `check_same_thread=False`, and provides the `get_db()` dependency generator for session lifecycle management.

---

### 7.3 Backend Core Layer (`backend/app/core/`)
* [backend/app/core/config.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/core/config.py):
  * **Use Case:** Pydantic `BaseSettings` schema that securely loads, parses, and validates environment variables from `.env` into a typed `settings` singleton used throughout the application.
* [backend/app/core/security.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/core/security.py):
  * **Use Case:** Implements HMAC-SHA256 signature verification (`verify_github_signature`) for incoming GitHub webhook payloads, computing the message digest using the configured secret and performing constant-time comparisons (`hmac.compare_digest`) to prevent timing attacks.
* [backend/app/core/auth.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/core/auth.py):
  * **Use Case:** Cryptographic authentication utilities. Handles password hashing and verification using `bcrypt`, JWT access token generation and decoding (`python-jose`), and defines the `get_current_user` FastAPI dependency for protecting authenticated endpoints.
* [backend/app/core/github_services.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/core/github_services.py):
  * **Use Case:** Automates GitHub webhook provisioning. Uses the PyGithub API to check if a webhook already exists on the target repository and automatically registers the MergeMind webhook endpoint (`/api/webhooks/github`) for `push` and `pull_request` events using the configured secret.

---

### 7.4 Backend API Routers (`backend/app/api/`)
* [backend/app/api/auth.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/api/auth.py):
  * **Use Case:** Exposes authentication routes: `/api/auth/register` (user account creation with duplicate checks), `/api/auth/login` (email/password verification returning JWT), and `/api/auth/me` (returns the authenticated user's profile).
* [backend/app/api/brain.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/api/brain.py):
  * **Use Case:** Orchestrates codebase ingestion and knowledge retrieval:
    * `POST /index`: Starts background cloning and AST indexing of a repository.
    * `POST /upload-pdf`: Ingests PDF or Markdown documentation into the Neo4j vector store.
    * `GET /status/latest` & `/status/{job_id}`: Polling endpoints for indexing job progress.
    * `GET /dashboard`: Aggregates repository summary metrics (PR counts, total files, code entities).
    * `GET /repositories`: Lists all indexed repositories in the Neo4j graph.
* [backend/app/api/pull_requests.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/api/pull_requests.py):
  * **Use Case:** Pull request management hub:
    * `GET /api/prs`: Lists all indexed PRs with status and priority filters.
    * `GET /api/prs/{pr_number}`: Retrieves comprehensive PR details including Neo4j graph data, live GitHub diffs, commits, and agent review output.
    * `POST /api/prs/{pr_number}/analyze`: Manually triggers the LangGraph agent review.
    * `POST /api/prs/{pr_number}/merge`: Executes a merge on GitHub via API and updates the graph status.
    * `POST /api/prs/{pr_number}/comment`: Posts agent fix summaries as issue comments on GitHub.
* [backend/app/api/webhooks.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/api/webhooks.py):
  * **Use Case:** Receives real-time GitHub webhook callbacks (`POST /api/webhooks/github`). Validates HMAC signatures, handles `ping` verification, routes `pull_request` actions (`opened`, `synchronize`, `closed`) to their respective handlers, and initiates re-indexing on default-branch `push` events.

---

### 7.5 Backend Agent Layer (`backend/app/agent/`)
* [backend/app/agent/orchestrator.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/agent/orchestrator.py):
  * **Use Case:** Core AI Agent engine implemented using LangGraph `StateGraph`. Defines the `PRState` typed dictionary and executes a 4-step workflow:
    1. `fetch_pr_context`: Gathers commits, diff patches, blast radius dependency counts from Neo4j, and top-3 RAG documentation chunks.
    2. `analyze_pr`: Invokes `ChatOllama(model="qwen2.5:7b")` with structured JSON output instructions to identify bugs, priority, and concrete code fixes.
    3. `route_pr`: Applies deterministic rules to route the PR to `AUTO_MERGE` or `REQUIRE_APPROVAL`.
    4. `execute_decision`: Auto-merges low-risk PRs if eligible and writes the complete review payload to Neo4j.

---

### 7.6 Backend Ingestion & Document Processing (`backend/app/ingestion/`)
* [backend/app/ingestion/repository_manager.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/ingestion/repository_manager.py):
  * **Use Case:** Handles repository cloning lifecycle. Queries GitHub for repository metadata, injects access tokens into clone URLs, and clones git repositories to unique local paths in `./data/repos/` to avoid filesystem conflicts.
* [backend/app/ingestion/scanner.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/ingestion/scanner.py):
  * **Use Case:** Traverses local filesystem directory trees, filters out ignored directories (`.git`, `node_modules`, `venv`, `__pycache__`), detects programming languages by file extensions, computes file metadata (size, last modified), and outputs structured lists of directories and files.
* [backend/app/ingestion/pdf_processor.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/ingestion/pdf_processor.py):
  * **Use Case:** Powers the documentation RAG system. Provides `get_embedding_model` for `SentenceTransformer('all-MiniLM-L6-v2')`. Features `process_pdf` using `PyPDFLoader` and `process_markdown` using `MarkdownHeaderTextSplitter`. Creates `Document` and `DocumentChunk` nodes in Neo4j and sets up the 384-dimensional cosine vector index (`document_chunk_index`).

---

### 7.7 Backend Brain & Incremental Sync (`backend/app/brain/`)
* [backend/app/brain/indexing_pipeline.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/brain/indexing_pipeline.py):
  * **Use Case:** Multi-threaded indexing pipeline. Coordinates `RepositoryManager`, `RepositoryScanner`, `PythonASTParser`, `NodeBuilder`, and `RelationshipBuilder`. Tracks progress states (`CLONING`, `SCANNING`, `ANALYZING`, `COMPLETED`) in memory for frontend polling.
* [backend/app/brain/pr_handlers.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/brain/pr_handlers.py):
  * **Use Case:** Decoupled GitHub webhook event dispatcher. Extracts `PullRequestModel`, upserts PR nodes in Neo4j, triggers background threads for incremental file updates, and launches the LangGraph agent review.
* [backend/app/brain/incremental_updater.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/brain/incremental_updater.py):
  * **Use Case:** Selective graph synchronization. Instead of re-scanning entire repositories on PR events, it queries the GitHub API for changed files, downloads updated contents, re-parses modified Python ASTs, upserts changed nodes, and removes deleted entities using Cypher `DETACH DELETE`.

---

### 7.8 Backend Graph Layer (`backend/app/graph/`)
* [backend/app/graph/neo4j_client.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/graph/neo4j_client.py):
  * **Use Case:** Neo4j driver connection manager. Manages driver lifecycle, provides active session instances via `get_session()`, and warms up schema nodes on initial connection.
* [backend/app/graph/constraints.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/graph/constraints.py):
  * **Use Case:** Schema integrity manager. Executes Cypher DDL statements to create uniqueness constraints on primary IDs for `Repository`, `Directory`, `File`, `Class`, `Function`, `Module`, `Package`, `Endpoint`, and `PullRequest` nodes.
* [backend/app/graph/node_builder.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/graph/node_builder.py):
  * **Use Case:** High-level Cypher query builder for creating and upserting nodes in Neo4j (`create_repository`, `create_directory`, `create_file`, `create_class`, `create_function`, `create_endpoint`, `create_pull_request`).
* [backend/app/graph/relationship_builder.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/graph/relationship_builder.py):
  * **Use Case:** Cypher relationship builder that creates directional graph edges: `[:CONTAINS]`, `[:DEFINES]`, `[:HAS_METHOD]`, `[:INHERITS]`, `[:IMPORTS]`, `[:CALLS]`, `[:IMPLEMENTED_BY]`, `[:TARGETS]`, and `[:MODIFIES]`.

---

### 7.9 Backend Parsers, Models & Scripts
* [backend/app/parsers/python_parser.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/parsers/python_parser.py):
  * **Use Case:** AST analysis engine. Traverses Python ASTs, injects parent pointers, and extracts classes, inheritance chains, functions, async methods, FastAPI route decorators, imports, and function call sites.
* [backend/app/models/code_entities.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/models/code_entities.py):
  * **Use Case:** Pydantic domain models representing graph entities: `DirectoryModel`, `FileModel`, `ClassModel`, `FunctionModel`, `EndpointModel`, `ImportModel`, `CallModel`, and `PullRequestModel`.
* [backend/app/models/user.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/models/user.py):
  * **Use Case:** SQLAlchemy ORM model mapping the `users` table in SQLite for user credentials.
* [backend/app/schemas/auth.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/schemas/auth.py):
  * **Use Case:** Pydantic request and response schemas for user registration, login, JWT token payloads, and profile responses.
* [backend/app/github/client.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/app/github/client.py):
  * **Use Case:** Wrapper around PyGithub for fetching repository metadata (owner, default branch, clone URL, HTML URL).
* [backend/scripts/seed_test_repository.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/scripts/seed_test_repository.py):
  * **Use Case:** Standalone CLI script to seed Neo4j with code entities from a local test directory for development and verification without requiring GitHub network calls.
* [backend/scripts/validate_graph.py](file:///Users/omdeshmukh/Desktop/MergeMind/backend/scripts/validate_graph.py):
  * **Use Case:** Diagnostic verification utility. Connects to Neo4j, executes count queries across all node labels and relationships, and outputs a summary of graph statistics.

---

### 7.10 Frontend Application & Core (`frontend/`)
* [frontend/package.json](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/package.json):
  * **Use Case:** Manages frontend dependencies (React 19, Vite 8, TailwindCSS 4, React Router 7, Axios, Lucide React, Oxlint).
* [frontend/vite.config.js](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/vite.config.js):
  * **Use Case:** Vite build tool configuration enabling `@vitejs/plugin-react` and local dev server settings.
* [frontend/index.html](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/index.html):
  * **Use Case:** Single-page application root HTML document containing meta viewport configurations and the root DOM element (`<div id="root">`).
* [frontend/src/main.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/main.jsx):
  * **Use Case:** React application bootstrap file. Mounts `<App />` within `<BrowserRouter>` and wraps it in `<AuthProvider>`.
* [frontend/src/index.css](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/index.css):
  * **Use Case:** Global stylesheet importing Tailwind CSS via `@import "tailwindcss";`.
* [frontend/src/App.css](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/App.css):
  * **Use Case:** Application-level CSS styles and component utility definitions.
* [frontend/src/App.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/App.jsx):
  * **Use Case:** Master route table for the frontend. Implements route guards (`ProtectedRoute` for authenticated sessions, `GuestRoute` for login/register pages) and configures nested routes for the dashboard.
* [frontend/src/context/AuthContext.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/context/AuthContext.jsx):
  * **Use Case:** React Context provider for user authentication. Manages user profile and token state in `localStorage`, sets global Axios `Authorization` bearer headers, and exposes `login`, `register`, and `logout` hooks.

---

### 7.11 Frontend Pages & Views (`frontend/src/pages/`)
* [frontend/src/pages/LoginPage.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/pages/LoginPage.jsx):
  * **Use Case:** Dual-mode authentication screen supporting both user registration and login. Provides animated password visibility toggling, input validation, and redirects to project setup or dashboard upon authentication.
* [frontend/src/pages/ProjectSetupPage.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/pages/ProjectSetupPage.jsx):
  * **Use Case:** First-time onboarding wizard. Accepts a GitHub access token, queries the GitHub API to list the user's repositories, allows repository selection, triggers the `/api/brain/index` endpoint, and redirects to the dashboard.
* [frontend/src/pages/DashboardLayout.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/pages/DashboardLayout.jsx):
  * **Use Case:** Persistent application layout containing the sidebar navigation (Pull Requests, All PRs, Add Doc, Architecture), active user profile badge, upgrade prompt, and `<Outlet />` for child pages.
* [frontend/src/pages/DashboardHome.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/pages/DashboardHome.jsx):
  * **Use Case:** Central analytics dashboard. Displays repository statistics (total PRs, active PRs, total files, indexed entities), live progress indicators for active background indexing jobs, and quick links to open PRs.
* [frontend/src/pages/AllPRsPage.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/pages/AllPRsPage.jsx):
  * **Use Case:** Comprehensive pull request management view. Features real-time text searching (by title, author, PR ID), status filtering (`All`, `OPEN`, `MERGED`, `CLOSED`), summary metric counters, and navigation to detailed PR workspaces.
* [frontend/src/pages/PRDetailPage.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/pages/PRDetailPage.jsx):
  * **Use Case:** Interactive PR review workbench. Features tabbed navigation across:
    * **Overview:** Metadata, branch tracking, mergeability status.
    * **Changes:** Full colored git diffs with additions and deletions breakdown.
    * **Commits:** Chronological commit history and authors.
    * **Agent Analysis:** AI risk assessment, priority reasoning, detected issues list, step-by-step fix recommendations, and one-click copyable code snippets.
    * **Actions:** On-demand agent re-analysis, direct PR merging via GitHub API, and posting suggested fixes as comments on GitHub.
* [frontend/src/pages/AddDocPage.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/pages/AddDocPage.jsx):
  * **Use Case:** Document upload interface supporting drag-and-drop ingestion of PDF and Markdown files into the Neo4j RAG vector database.
* [frontend/src/pages/ArchitecturePage.jsx](file:///Users/omdeshmukh/Desktop/MergeMind/frontend/src/pages/ArchitecturePage.jsx):
  * **Use Case:** Architecture visualization screen displaying status and representations of the repository's structural knowledge graph.

---

## 8. Summary & Architectural Merits

MergeMind's hybrid architecture pairs structural graph analytics with autonomous LLM reasoning to solve the fundamental challenges of automated pull request reviews:

1. **Deterministic Context Over Raw Text Search:** By compiling source code into an AST graph in Neo4j, MergeMind understands dependencies, inheritance, and route handlers before invoking the LLM, eliminating context-window truncation issues.
2. **Blast Radius-Informed Risk Classification:** Changes are evaluated not only by diff size, but by how many downstream components depend on the modified files, preventing breaking changes from reaching production.
3. **Enterprise Safety & Human Oversight:** The agent automates tedious review tasks while keeping maintainers in control: auto-merging is restricted to low-risk, error-free PRs, and review feedback is staged in the dashboard for verification before being posted back to GitHub.
