import json
from typing import List, Optional, TypedDict
from github import Github
from langchain_core.messages import SystemMessage
from langchain_ollama import ChatOllama
from langgraph.graph import END, StateGraph

from app.agent.risk_analyzer import evaluate_static_risks
from app.core.config import settings
from app.graph.neo4j_client import neo4j_client
from app.ingestion.pdf_processor import query_rag_chunks


class PRState(TypedDict):
    repo_full_name: str
    pr_number: int
    project_id: str
    user_id: Optional[int]
    github_token: str
    diff: str
    commits: str
    changed_files: List[str]
    critical_reasons: List[str]
    rag_context: str
    graph_context: str
    priority: str
    priority_reason: str
    has_errors: bool
    summary: str
    issues: List[str]
    fix_steps: List[str]
    fix_code: str
    fix_suggestion: str
    github_comment: str
    decision: str
    status_message: str


def fetch_pr_context(state: PRState) -> PRState:
    print(f"[Agent] Fetching context for PR #{state['pr_number']} in {state['repo_full_name']} (project: {state.get('project_id')})")
    if not state.get("github_token"):
        print("[Agent] No github token provided, skipping github fetch.")
        return state

    project_id = state.get("project_id", "")
    user_id = state.get("user_id")

    try:
        g = Github(state["github_token"])
        repo = g.get_repo(state["repo_full_name"])
        pr = repo.get_pull(state["pr_number"])

        commits = [commit.commit.message for commit in pr.get_commits()]
        state["commits"] = "\n".join(commits)

        diff = []
        changed_files = []
        for f in pr.get_files():
            diff.append(f"--- File: {f.filename} ({f.status})\n{f.patch or ''}")
            changed_files.append(f.filename)
        state["diff"] = "\n\n".join(diff)
        state["changed_files"] = changed_files

        _, critical_reasons = evaluate_static_risks(changed_files, state["diff"])
        state["critical_reasons"] = critical_reasons

        # Strictly tenant-isolated Graph Context
        graph_context = []
        if project_id and user_id is not None:
            with neo4j_client.get_session() as session:
                for filename in changed_files:
                    cypher = """
                        MATCH (f:File {path: $filename, project_id: $project_id, user_id: $user_id})
                        OPTIONAL MATCH (f)<-[:DEPENDS_ON|IMPORTS]-(other)
                        WHERE other.project_id = $project_id AND other.user_id = $user_id
                        RETURN count(other) AS dep_count
                    """
                    res = session.run(
                        cypher,
                        filename=filename,
                        project_id=project_id,
                        user_id=user_id,
                    ).single()
                    if res and res["dep_count"] > 0:
                        graph_context.append(
                            f"- '{filename}' has {res['dep_count']} direct dependent module(s) in the codebase graph."
                        )
                    else:
                        graph_context.append(
                            f"- '{filename}' has low or isolated direct graph dependents."
                        )
        state["graph_context"] = "\n".join(graph_context)

        # Strictly tenant-isolated RAG Context (fails closed if user_id or project_id is missing)
        rag_context = []
        if project_id and user_id is not None:
            for filename in changed_files[:5]:
                matched_chunks = query_rag_chunks(
                    query_text=filename,
                    project_id=project_id,
                    user_id=user_id,
                    top_k=2,
                )
                rag_context.extend(matched_chunks)
        state["rag_context"] = (
            "\n\n".join(rag_context[:6]) if rag_context else "No project documentation chunks found."
        )

    except Exception as e:
        print(f"[Agent] Error fetching PR details: {e}")

    return state


def analyze_pr(state: PRState) -> PRState:
    print(f"[Agent] Analyzing PR #{state['pr_number']} with LLM and Risk Rules...")

    critical_triggers = "\n".join([f"- {r}" for r in state.get("critical_reasons", [])])
    if not critical_triggers:
        critical_triggers = "None detected by pre-scanner."

    prompt = f"""
You are MergeMind's Principal AI Code Reviewer and Architecture Orchestrator analyzing a Pull Request.

==================== STRICT PR ANALYSIS INSTRUCTIONS ====================

1. MANDATORY HIGH PRIORITY RULES:
   - DATABASE FILES: If the PR changes any database connection, config, migration, alembic, knex, prisma, or .sql file, IT MUST BE MARKED 'HIGH'.
   - .ENV & SECRETS: If the PR modifies or pushes .env, .env.*, credentials, tokens, or private keys, IT MUST BE MARKED 'HIGH'.
   - AUTHENTICATION FILES: If the PR modifies auth.py, security.py, token handling, jwt, login, or access control logic, IT MUST BE MARKED 'HIGH'.
   - DATABASE COLLECTION / SCHEMA / MODEL FILES: If any models/ or schemas/ or entity files are modified, IT MUST BE MARKED 'HIGH' (do NOT depend only on blast radius — schema changes affect data integrity across the system).
   - CODE ERRORS & BUGS: If ANY file in the PR contains syntax errors, runtime errors, logic bugs, unhandled null/undefined values, missing exception handling, or security vulnerabilities, IT MUST BE MARKED 'HIGH'.
   - BLAST RADIUS: If multiple dependents in the graph are affected, IT MUST BE MARKED 'HIGH'.

2. LOW PRIORITY CRITERIA:
   - A PR can ONLY be classified as 'LOW' priority if:
     a) Zero database files, zero .env files, zero auth files, and zero model/schema files are modified.
     b) has_errors is strictly FALSE (diff is clean, correct, and bug-free).
     c) Blast radius is minimal and isolated.

3. JUNIOR DEVELOPER REVIEW COMMENT:
   - Provide an educational, constructive, and junior-developer-friendly comment formatted in Markdown that the reviewer can post directly to GitHub.
   - It should clearly explain WHERE the error or improvement is, WHY it matters (conceptually and practically), and HOW to fix it with the exact corrected code.

==================== PR CONTEXT ====================

Commit Messages:
{state.get('commits', 'No commits found')}

Changed Files:
{', '.join(state.get('changed_files', []))}

Pre-Analysis Critical File Detections:
{critical_triggers}

Blast Radius (Codebase Graph Dependents):
{state.get('graph_context', 'None')}

Project Knowledge & Documentation Context (RAG):
{state.get('rag_context', 'None')}

PR Code Diff:
{state.get('diff', '')}

==================== REQUIRED OUTPUT FORMAT ====================
Output STRICTLY valid JSON with no markdown backtick fences:
{{
    "priority": "HIGH" | "LOW",
    "priority_reason": "Clear explanation of why this priority was assigned (explicitly cite database/schema/auth/.env/error triggers)",
    "has_errors": true | false,
    "summary": "Executive architectural summary of the changes and impact",
    "issues": ["Concise description of issue 1", "Concise description of issue 2"],
    "fix_steps": ["Actionable step 1", "Actionable step 2"],
    "fix_code": "The complete, clean corrected code snippet for the developer",
    "fix_suggestion": "Detailed explanation of the required fixes",
    "github_comment": "Junior-developer-friendly GitHub review comment in markdown ready to copy/post"
}}
"""

    llm = ChatOllama(model=settings.OLLAMA_MODEL, format="json", temperature=0)

    try:
        msg = llm.invoke([SystemMessage(content=prompt)])
        content = msg.content.strip()
        if content.startswith("```"):
            lines = content.splitlines()
            if lines[0].startswith("```"):
                lines = lines[1:]
            if lines and lines[-1].startswith("```"):
                lines = lines[:-1]
            content = "\n".join(lines).strip()

        result = json.loads(content)

        state["priority"] = str(result.get("priority", "LOW")).upper()
        state["priority_reason"] = str(result.get("priority_reason", ""))
        state["has_errors"] = bool(result.get("has_errors", False))
        state["summary"] = str(result.get("summary", ""))

        issues = result.get("issues", [])
        if isinstance(issues, str):
            issues = [issues]
        state["issues"] = [str(i) for i in issues if str(i).strip()]

        fix_steps = result.get("fix_steps", [])
        if isinstance(fix_steps, str):
            fix_steps = [fix_steps]
        state["fix_steps"] = [str(s) for s in fix_steps if str(s).strip()]

        state["fix_code"] = str(result.get("fix_code", ""))
        state["fix_suggestion"] = str(result.get("fix_suggestion", ""))
        state["github_comment"] = str(result.get("github_comment", ""))

    except Exception as e:
        print(f"[Agent] LLM parsing warning: {e}")
        state["priority"] = "HIGH"
        state["has_errors"] = True
        state["issues"] = ["Automated parsing failed; requires manual verification."]
        state["fix_steps"] = ["Inspect the diff manually."]
        state["fix_code"] = ""
        state["fix_suggestion"] = "Please review the code changes manually."
        state["summary"] = "PR review requires manual inspection."
        state["github_comment"] = "Automated review encountered an error. Please inspect the code changes manually."

    critical_reasons = state.get("critical_reasons", [])
    if critical_reasons:
        state["priority"] = "HIGH"
        prefix = "Critical files modified: " + "; ".join(critical_reasons) + ". "
        if prefix not in state["priority_reason"]:
            state["priority_reason"] = prefix + state.get("priority_reason", "")

    if state["has_errors"]:
        state["priority"] = "HIGH"
        if "error" not in state.get("priority_reason", "").lower() and "issue" not in state.get("priority_reason", "").lower():
            state["priority_reason"] = "Errors or code risks detected in diff. " + state.get("priority_reason", "")

    if not state.get("github_comment") and (state["has_errors"] or state["issues"]):
        comment_parts = [
            f"### MergeMind Automated Code Review — PR #{state['pr_number']}",
            "",
            "Our architecture and code quality analysis detected areas that need attention before merging:",
            "",
            "#### Issues Identified:",
        ]
        for idx, issue in enumerate(state.get("issues", [])):
            comment_parts.append(f"{idx+1}. {issue}")

        if state.get("fix_steps"):
            comment_parts.append("")
            comment_parts.append("#### Recommended Action Steps:")
            for idx, step in enumerate(state["fix_steps"]):
                comment_parts.append(f"{idx+1}. {step}")

        if state.get("fix_code"):
            comment_parts.append("")
            comment_parts.append("#### Suggested Code Fix:")
            comment_parts.append("```python")
            comment_parts.append(state["fix_code"])
            comment_parts.append("```")

        state["github_comment"] = "\n".join(comment_parts)

    return state


def route_pr(state: PRState) -> PRState:
    if state["has_errors"]:
        state["decision"] = "REQUIRE_APPROVAL"
    elif state["priority"] == "LOW":
        state["decision"] = "AUTO_MERGE"
    else:
        state["decision"] = "REQUIRE_APPROVAL"
    return state


def execute_decision(state: PRState) -> PRState:
    project_id = state.get("project_id", "")
    user_id = state.get("user_id")
    if not project_id or user_id is None:
        return state

    pr_id = f"pr:{project_id}:{state['pr_number']}"

    if state["decision"] == "AUTO_MERGE" and state.get("github_token"):
        try:
            g = Github(state["github_token"])
            repo = g.get_repo(state["repo_full_name"])
            pr = repo.get_pull(state["pr_number"])
            pr.merge(commit_message="Auto-merged by MergeMind Agent (Low Priority, No Risks)")
            status = "MERGED"
            state["status_message"] = "Merged automatically."
        except Exception as e:
            print(f"[Agent] Auto-merge failed: {e}")
            status = "READY_TO_MERGE"
            state["status_message"] = f"Failed to merge automatically: {e}"
    else:
        status = "PENDING_APPROVAL" if state["has_errors"] or state["priority"] == "HIGH" else "READY_TO_MERGE"
        state["status_message"] = "Analysis complete. Waiting for review."

    with neo4j_client.get_session() as session:
        session.run(
            """
            MATCH (pr:PullRequest {id: $id, project_id: $project_id, user_id: $user_id})
            SET pr.agent_priority = $priority,
                pr.agent_priority_reason = $priority_reason,
                pr.agent_has_errors = $has_errors,
                pr.agent_issues = $issues,
                pr.agent_fix_steps = $fix_steps,
                pr.agent_fix_code = $fix_code,
                pr.agent_fix = $fix,
                pr.agent_github_comment = $github_comment,
                pr.agent_summary = $summary,
                pr.agent_status = $status
            """,
            id=pr_id,
            project_id=project_id,
            user_id=user_id,
            priority=state["priority"],
            priority_reason=state.get("priority_reason", ""),
            has_errors=state["has_errors"],
            issues=[str(i) for i in state.get("issues", [])],
            fix_steps=[str(s) for s in state.get("fix_steps", [])],
            fix_code=str(state.get("fix_code", "")),
            fix=str(state.get("fix_suggestion", "")),
            github_comment=str(state.get("github_comment", "")),
            summary=str(state.get("summary", "")),
            status=status,
        )

    return state


workflow = StateGraph(PRState)
workflow.add_node("fetch_context", fetch_pr_context)
workflow.add_node("analyze", analyze_pr)
workflow.add_node("route", route_pr)
workflow.add_node("execute", execute_decision)

workflow.set_entry_point("fetch_context")
workflow.add_edge("fetch_context", "analyze")
workflow.add_edge("analyze", "route")
workflow.add_edge("route", "execute")
workflow.add_edge("execute", END)

app_graph = workflow.compile()


def run_agent_for_pr(
    repo_full_name: str,
    pr_number: int,
    github_token: str,
    project_id: str = "",
    user_id: Optional[int] = None,
):
    if not project_id or user_id is None:
        raise ValueError("Both project_id and user_id are required to run PR analysis.")

    initial_state: PRState = {
        "repo_full_name": repo_full_name,
        "pr_number": pr_number,
        "project_id": project_id,
        "user_id": user_id,
        "github_token": github_token,
        "diff": "",
        "commits": "",
        "changed_files": [],
        "critical_reasons": [],
        "rag_context": "",
        "graph_context": "",
        "priority": "",
        "priority_reason": "",
        "has_errors": False,
        "summary": "",
        "issues": [],
        "fix_steps": [],
        "fix_code": "",
        "fix_suggestion": "",
        "github_comment": "",
        "decision": "",
        "status_message": "",
    }
    app_graph.invoke(initial_state)
