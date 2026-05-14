"""
rag_engine.py - Core RAG pipeline for the Goal-Based Learning Assistant.

Handles document loading, chunking, embedding generation, FAISS vector
store management, and LLM-powered generation for study plans and Q&A.
"""

import os
import json
import shutil
import traceback
from pathlib import Path

from dotenv import load_dotenv
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_community.document_loaders import PyPDFLoader, TextLoader
from langchain_community.embeddings import HuggingFaceEmbeddings
from langchain_community.vectorstores import FAISS
from langchain.prompts import PromptTemplate
from huggingface_hub import InferenceClient

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
print("DEBUG: rag_engine.py is reloading...")
BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")
UPLOAD_DIR = BASE_DIR / "uploads"
FAISS_INDEX_DIR = BASE_DIR / "faiss_index"
UPLOAD_DIR.mkdir(exist_ok=True)

# ---------------------------------------------------------------------------
# Embedding model (runs locally – free, no API key needed)
# ---------------------------------------------------------------------------
_embedding_model = None


def get_embedding_model():
    """Lazy-load the embedding model so startup is fast."""
    global _embedding_model
    if _embedding_model is None:
        _embedding_model = HuggingFaceEmbeddings(
            model_name="all-MiniLM-L6-v2",
            model_kwargs={"device": "cpu"},
        )
    return _embedding_model


# ---------------------------------------------------------------------------
# LLM (Hugging Face Inference Providers API)
# ---------------------------------------------------------------------------
_inference_client = None


def _get_inference_client():
    """Lazy-load the HuggingFace InferenceClient."""
    global _inference_client
    if _inference_client is None:
        api_key = os.getenv("HUGGINGFACE_API_KEY", "").strip()
        if not api_key or api_key == "hf_your_token_here":
            raise ValueError(
                "HUGGINGFACE_API_KEY is not set correctly. "
                "Open backend/.env and replace hf_your_token_here with your real "
                "Hugging Face token from https://huggingface.co/settings/tokens, "
                "then restart the server."
            )
        _inference_client = InferenceClient(token=api_key)
    return _inference_client


def query_huggingface(prompt: str) -> str:
    """Send a prompt to a HuggingFace model via the Inference Providers API.

    Uses the huggingface_hub InferenceClient which routes through
    router.huggingface.co and automatically selects the best provider.
    """
    client = _get_inference_client()

    # Models to try, in preference order (chat-completion capable)
    models_to_try = [
        ("Qwen-2.5-7B", "Qwen/Qwen2.5-7B-Instruct"),
        ("Gemma-2-2B", "google/gemma-2-2b-it"),
    ]

    last_error = None
    for model_name, repo_id in models_to_try:
        try:
            print(f"Trying model: {model_name} ({repo_id})")
            result = client.chat.completions.create(
                model=repo_id,
                messages=[{"role": "user", "content": prompt}],
                max_tokens=1024,
            )
            text = result.choices[0].message.content
            print(f"Model {model_name} succeeded (response length: {len(text)})")
            return text
        except Exception as e:
            print(f"Model {model_name} ({repo_id}) failed: {e}")
            last_error = e
            continue

    raise ValueError(
        f"All LLM models failed. Last error: {last_error}. "
        f"Please ensure your HUGGINGFACE_API_KEY is valid and has "
        f"Inference Providers access. Visit "
        f"https://huggingface.co/settings/tokens to verify your API key."
    )


# ---------------------------------------------------------------------------
# Document ingestion
# ---------------------------------------------------------------------------
def load_and_split_document(file_path: str):
    """Load a PDF or text file and split it into chunks."""
    ext = Path(file_path).suffix.lower()
    if ext == ".pdf":
        loader = PyPDFLoader(file_path)
    elif ext in (".txt", ".md"):
        loader = TextLoader(file_path, encoding="utf-8")
    else:
        raise ValueError(f"Unsupported file type: {ext}")

    documents = loader.load()
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=800,
        chunk_overlap=150,
        separators=["\n\n", "\n", ". ", " ", ""],
    )
    return splitter.split_documents(documents)


def ingest_file(file_path: str):
    """
    Process a single file → generate embeddings → merge into the FAISS index.
    Returns the number of chunks created.
    """
    chunks = load_and_split_document(file_path)
    if not chunks:
        return 0

    embeddings = get_embedding_model()

    if FAISS_INDEX_DIR.exists():
        existing_db = FAISS.load_local(
            str(FAISS_INDEX_DIR), embeddings, allow_dangerous_deserialization=True
        )
        new_db = FAISS.from_documents(chunks, embeddings)
        existing_db.merge_from(new_db)
        existing_db.save_local(str(FAISS_INDEX_DIR))
    else:
        db = FAISS.from_documents(chunks, embeddings)
        db.save_local(str(FAISS_INDEX_DIR))

    return len(chunks)


# ---------------------------------------------------------------------------
# Retriever
# ---------------------------------------------------------------------------
def get_retriever(k: int = 5):
    """Return a FAISS retriever, or None if no index exists."""
    if not FAISS_INDEX_DIR.exists():
        return None
    embeddings = get_embedding_model()
    db = FAISS.load_local(
        str(FAISS_INDEX_DIR), embeddings, allow_dangerous_deserialization=True
    )
    return db.as_retriever(search_kwargs={"k": k})


# ---------------------------------------------------------------------------
# Study-plan generation
# ---------------------------------------------------------------------------
PLAN_PROMPT = PromptTemplate(
    input_variables=["context", "goal", "duration"],
    template="""\
You are an expert academic study-plan generator.

Using ONLY the following reference material extracted from the student's notes,
create a structured, week-by-week (or day-by-day if the duration is short)
study plan for the goal described below.

--- REFERENCE MATERIAL ---
{context}
--------------------------

GOAL: {goal}
DURATION: {duration}

RULES:
1. Break the plan into clearly numbered topics/subtopics.
2. Each item must be a concrete, actionable study task.
3. Distribute the workload evenly across the given duration.
4. If the reference material is insufficient, note what extra resources
   the student should seek, but still build a plan from what is available.
5. Return the plan as a JSON array of objects with the keys:
   "week" (or "day"), "topic", "description", "resources".
   Example:
   [
     {{"week": 1, "topic": "Introduction to ML", "description": "Read chapters 1-2, summarize key definitions.", "resources": "Notes pp. 1-15"}},
     ...
   ]
6. Return ONLY the JSON array, no extra text.
""",
)


def generate_study_plan(goal: str, duration: str):
    """Generate a structured study plan using RAG."""
    retriever = get_retriever(k=8)
    if retriever is None:
        return {
            "error": "No documents have been uploaded yet. Please upload your notes first."
        }

    # Retrieve relevant context
    docs = retriever.invoke(goal)
    context = "\n\n".join(doc.page_content for doc in docs)

    prompt = PLAN_PROMPT.format(context=context, goal=goal, duration=duration)
    raw = query_huggingface(prompt).strip()

    # Parse the JSON from the LLM response
    # Strip markdown code fences if present
    if raw.startswith("```"):
        raw = raw.split("\n", 1)[1]  # remove first line
        raw = raw.rsplit("```", 1)[0]  # remove last fence

    try:
        plan = json.loads(raw)
    except json.JSONDecodeError:
        plan = [{"week": 1, "topic": "Generated Plan", "description": raw, "resources": "N/A"}]

    return {"plan": plan}


# ---------------------------------------------------------------------------
# Chat / Q&A
# ---------------------------------------------------------------------------
QA_PROMPT = PromptTemplate(
    input_variables=["context", "question"],
    template="""\
You are a helpful academic tutor. Answer the student's question using
ONLY the reference material provided below. If the answer is not in the
material, say so clearly and suggest what the student should look up.

--- REFERENCE MATERIAL ---
{context}
--------------------------

QUESTION: {question}

Provide a clear, well-structured answer.
""",
)


def chat_with_notes(question: str):
    """Answer a question using the uploaded knowledge base."""
    retriever = get_retriever(k=5)
    if retriever is None:
        return {
            "error": "No documents have been uploaded yet. Please upload your notes first."
        }

    docs = retriever.invoke(question)
    context = "\n\n".join(doc.page_content for doc in docs)

    prompt = QA_PROMPT.format(context=context, question=question)
    raw_answer = query_huggingface(prompt).strip()

    return {"answer": raw_answer, "sources": [d.metadata for d in docs]}
