from typing import Optional
from app.graph.neo4j_client import neo4j_client
from app.models.code_entities import (
    DirectoryModel, FileModel, ClassModel, FunctionModel, EndpointModel, PullRequestModel
)

class NodeBuilder:
    def __init__(self):
        pass

    def create_repository(
        self,
        repo_id: str,
        name: str,
        url: str = "",
        project_id: str = "",
        user_id: Optional[int] = None
    ):
        query = """
        MERGE (r:Repository {id: $repo_id})
        SET r.name = $name,
            r.github_url = $url,
            r.project_id = $project_id,
            r.user_id = $user_id,
            r.indexed_at = timestamp(),
            r.status = 'COMPLETED'
        WITH r
        WHERE $project_id <> ""
        MERGE (p:Project {id: $project_id})
        SET p.name = coalesce(p.name, $name),
            p.user_id = $user_id,
            p.repository_url = $url
        MERGE (p)-[:HAS_REPOSITORY]->(r)
        """
        with neo4j_client.get_session() as session:
            session.run(query, repo_id=repo_id, name=name, url=url, project_id=project_id, user_id=user_id)

    def create_directory(self, d: DirectoryModel):
        query = """
        MERGE (dir:Directory {id: $id})
        SET dir.path = $path,
            dir.name = $name,
            dir.repository_id = $repo_id,
            dir.project_id = $project_id,
            dir.user_id = $user_id
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                id=d.id,
                path=d.path,
                name=d.name,
                repo_id=d.repository_id,
                project_id=d.project_id or "",
                user_id=d.user_id
            )

    def create_file(self, f: FileModel):
        query = """
        MERGE (file:File {id: $id})
        SET file.path = $path,
            file.name = $name,
            file.extension = $extension,
            file.language = $language,
            file.size_bytes = $size_bytes,
            file.line_count = $line_count,
            file.hash = $hash,
            file.repository_id = $repo_id,
            file.project_id = $project_id,
            file.user_id = $user_id,
            file.last_modified = $last_modified
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                id=f.id, path=f.path, name=f.name, extension=f.extension,
                language=f.language, size_bytes=f.size_bytes, line_count=f.line_count,
                hash=f.hash, repo_id=f.repository_id, project_id=f.project_id or "",
                user_id=f.user_id, last_modified=f.last_modified
            )

    def create_class(self, c: ClassModel):
        query = """
        MERGE (cls:Class {id: $id})
        SET cls.name = $name,
            cls.file_id = $file_id,
            cls.project_id = $project_id,
            cls.user_id = $user_id,
            cls.start_line = $start_line,
            cls.end_line = $end_line,
            cls.docstring = $docstring
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                id=c.id, name=c.name, file_id=c.file_id,
                project_id=c.project_id or "", user_id=c.user_id,
                start_line=c.start_line, end_line=c.end_line, docstring=c.docstring
            )

    def create_function(self, f: FunctionModel):
        query = """
        MERGE (func:Function {id: $id})
        SET func.name = $name,
            func.file_id = $file_id,
            func.class_id = $class_id,
            func.project_id = $project_id,
            func.user_id = $user_id,
            func.start_line = $start_line,
            func.end_line = $end_line,
            func.docstring = $docstring,
            func.is_async = $is_async
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                id=f.id, name=f.name, file_id=f.file_id, class_id=f.class_id,
                project_id=f.project_id or "", user_id=f.user_id,
                start_line=f.start_line, end_line=f.end_line, docstring=f.docstring,
                is_async=f.is_async
            )

    def create_endpoint(self, e: EndpointModel):
        query = """
        MERGE (endp:Endpoint {id: $id})
        SET endp.method = $method,
            endp.path = $path,
            endp.file_id = $file_id,
            endp.function_id = $function_id,
            endp.project_id = $project_id,
            endp.user_id = $user_id,
            endp.framework = $framework
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                id=e.id, method=e.method, path=e.path,
                file_id=e.file_id, function_id=e.function_id,
                project_id=e.project_id or "", user_id=e.user_id,
                framework=e.framework
            )

    def create_pull_request(self, pr: PullRequestModel):
        """Creates or updates a PullRequest node in Neo4j."""
        query = """
        MERGE (pr:PullRequest {id: $id})
        SET pr.pr_number = $pr_number,
            pr.title = $title,
            pr.author = $author,
            pr.status = $status,
            pr.base_branch = $base_branch,
            pr.head_branch = $head_branch,
            pr.repository_id = $repository_id,
            pr.project_id = $project_id,
            pr.user_id = $user_id,
            pr.github_url = $github_url,
            pr.created_at = $created_at,
            pr.updated_at = timestamp()
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                id=pr.id,
                pr_number=pr.pr_number,
                title=pr.title,
                author=pr.author,
                status=pr.status,
                base_branch=pr.base_branch,
                head_branch=pr.head_branch,
                repository_id=pr.repository_id,
                project_id=pr.project_id or "",
                user_id=pr.user_id,
                github_url=pr.github_url,
                created_at=pr.created_at
            )

    def update_pull_request_status(self, pr_id: str, status: str):
        """Updates only the status field of an existing PullRequest node."""
        query = """
        MATCH (pr:PullRequest {id: $pr_id})
        SET pr.status = $status,
            pr.closed_at = timestamp()
        """
        with neo4j_client.get_session() as session:
            session.run(query, pr_id=pr_id, status=status)

    def delete_file_entities(self, file_id: str):
        """
        Removes a deleted file and all its owned Code entities (Classes, Functions)
        from the graph. Uses DETACH DELETE to also remove all relationships.
        """
        query = """
        MATCH (f:File {id: $file_id})
        OPTIONAL MATCH (f)-[:DEFINES]->(entity)
        DETACH DELETE entity, f
        """
        with neo4j_client.get_session() as session:
            session.run(query, file_id=file_id)
