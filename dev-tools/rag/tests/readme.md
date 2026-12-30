# 🧪 RAG test project

This folder holds a small shop application with known answers. It exists to check that the local RAG index:

- **finds the links** between a frontend and two backends, across three languages;
- **invents no link** that is not in the code;
- **follows a change** from one end to the other, for example from a Python price to a React form;
- **finds the right files** from a question in plain words, so that ranking changes and models can be compared.

The code is only meant to be indexed. It has no installed dependencies and is not meant to be built or run.

## 📁 Contents

| Path | What it is |
| :--- | :--- |
| [project-to-test/frontend](./project-to-test/frontend) | React 19 shop page in TS, TSX and one plain JS file |
| [project-to-test/backend/java](./project-to-test/backend/java) | Spring order service |
| [project-to-test/backend/python](./project-to-test/backend/python) | FastAPI pricing, stock and recommendation service |
| [project-to-test.relations.json](./project-to-test.relations.json) | Every expected link between the three |
| [project-to-test.queries.json](./project-to-test.queries.json) | 24 questions, each with the files that answer it |

The two JSON files sit outside `project-to-test/` so that the index never reads its own answers.

## 🔗 Expected links

| From → to | Link |
| :--- | :--- |
| React → Java | `POST /api/orders`, `GET /api/orders/{}`, `GET /api/customers/{}` |
| React → Python | `GET /api/recommendations/{}`, `POST /api/events` |
| Java → Python | `GET /prices/{}`, `POST /stock/reservations` |
| Java → Python | Kafka topic `orders.created` |

## ▶️ How to use it

Run these from the repository root. They need PostgreSQL 19 with `pgvector`, and start their own temporary instance.

**Automated test** (also part of `npm test`):

```bash
node --experimental-strip-types --test src/services/rag/rag-project.spec.ts
```

**Show the links and score the search:**

```bash
node --experimental-strip-types dev-tools/rag/eval-retrieval.ts dev-tools/rag/tests/project-to-test
```

**Compare search by meaning.** With `ollama serve` running, add an embedding model, then optionally a summary model:

```bash
node --experimental-strip-types dev-tools/rag/eval-retrieval.ts dev-tools/rag/tests/project-to-test nomic-embed-text
node --experimental-strip-types dev-tools/rag/eval-retrieval.ts dev-tools/rag/tests/project-to-test nomic-embed-text qwen2.5-coder:7b
```

**Try it in VS Code.** Copy the project outside the repository first:

```bash
cp -R dev-tools/rag/tests/project-to-test /tmp/shop
code /tmp/shop
```

Then, in the **RAG** tab, **Sync**, search `get_price` and list its dependents. Opened in place, the folder would share the database of the whole repository, and the results would be mixed.

## ✏️ Changing the project

- When you add or remove a link in the code, update `project-to-test.relations.json`. The test fails on a missing link and on an extra one.
- When you add a file, add a question for it in `project-to-test.queries.json`. Avoid the identifiers of the code, or words alone will find the file.
- Scores from 24 questions on about 30 files show large effects only. To measure a small ranking change, run `eval-retrieval.ts` on this repository instead.
