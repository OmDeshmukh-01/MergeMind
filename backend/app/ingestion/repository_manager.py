import re
import uuid
from pathlib import Path
from typing import Optional
from git import Repo
from app.github.client import github_client
from app.core.security import redact_secrets


class RepositoryManager:
    def __init__(self, base_clone_dir: str = "./data/repos"):
        self.base_clone_dir = Path(base_clone_dir)
        self.base_clone_dir.mkdir(parents=True, exist_ok=True)

    def process_repository(
        self,
        repo_url: str,
        github_token: Optional[str] = None,
        user_id: Optional[int] = None,
        project_id: str = "",
    ):
        """
        Parses URL, fetches info, clones repo into a user-isolated directory,
        strips embedded credentials from git remote, and returns local path and info.
        """
        parts = repo_url.rstrip("/").split("/")
        if len(parts) < 2:
            raise ValueError("Invalid repository URL")

        owner = re.sub(r"[^a-zA-Z0-9._\-]", "_", parts[-2])
        repo_name = re.sub(r"[^a-zA-Z0-9._\-]", "_", parts[-1].replace(".git", ""))
        full_name = f"{parts[-2]}/{parts[-1].replace('.git', '')}"

        repo_info = github_client.get_repository_info(full_name, github_token)

        user_dir = self.base_clone_dir / f"user_{user_id or 'anon'}"
        user_dir.mkdir(parents=True, exist_ok=True)

        unique_id = str(uuid.uuid4())[:8]
        safe_proj = re.sub(r"[^a-zA-Z0-9._\-]", "_", project_id) if project_id else f"{owner}_{repo_name}"
        clone_path = user_dir / f"{safe_proj}_{unique_id}"

        clean_clone_url = repo_info["clone_url"]
        auth_clone_url = clean_clone_url
        if github_token and clean_clone_url.startswith("https://"):
            auth_clone_url = clean_clone_url.replace("https://", f"https://{github_token}@")

        try:
            repo = Repo.clone_from(auth_clone_url, clone_path)
            # Strip token from git remote config on disk
            if github_token and repo.remotes:
                repo.remotes.origin.set_url(clean_clone_url)
        except Exception as e:
            raise RuntimeError(redact_secrets(str(e)))

        return {
            "local_path": str(clone_path),
            "info": repo_info,
        }


repository_manager = RepositoryManager(base_clone_dir="./data/repos")
