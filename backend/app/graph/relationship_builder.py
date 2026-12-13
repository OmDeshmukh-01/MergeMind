from typing import Optional
from app.graph.neo4j_client import neo4j_client


class RelationshipBuilder:
    def __init__(self):
        pass

    def link_repository_to_directory(self, repo_id: str, dir_id: str):
        query = """
        MATCH (r:Repository {id: $repo_id}), (d:Directory {id: $dir_id})
        MERGE (r)-[:CONTAINS]->(d)
        """
        with neo4j_client.get_session() as session:
            session.run(query, repo_id=repo_id, dir_id=dir_id)

    def link_repository_to_file(self, repo_id: str, file_id: str):
        query = """
        MATCH (r:Repository {id: $repo_id}), (f:File {id: $file_id})
        MERGE (r)-[:CONTAINS]->(f)
        """
        with neo4j_client.get_session() as session:
            session.run(query, repo_id=repo_id, file_id=file_id)

    def link_directory_to_directory(self, parent_id: str, child_id: str):
        query = """
        MATCH (p:Directory {id: $parent_id}), (c:Directory {id: $child_id})
        MERGE (p)-[:CONTAINS]->(c)
        """
        with neo4j_client.get_session() as session:
            session.run(query, parent_id=parent_id, child_id=child_id)

    def link_directory_to_file(self, dir_id: str, file_id: str):
        query = """
        MATCH (d:Directory {id: $dir_id}), (f:File {id: $file_id})
        MERGE (d)-[:CONTAINS]->(f)
        """
        with neo4j_client.get_session() as session:
            session.run(query, dir_id=dir_id, file_id=file_id)

    def link_file_to_class(self, file_id: str, class_id: str):
        query = """
        MATCH (f:File {id: $file_id}), (c:Class {id: $class_id})
        MERGE (f)-[:DEFINES]->(c)
        """
        with neo4j_client.get_session() as session:
            session.run(query, file_id=file_id, class_id=class_id)

    def link_file_to_function(self, file_id: str, func_id: str):
        query = """
        MATCH (f:File {id: $file_id}), (fn:Function {id: $func_id})
        MERGE (f)-[:DEFINES]->(fn)
        """
        with neo4j_client.get_session() as session:
            session.run(query, file_id=file_id, func_id=func_id)

    def link_class_to_method(self, class_id: str, func_id: str):
        query = """
        MATCH (c:Class {id: $class_id}), (fn:Function {id: $func_id})
        MERGE (c)-[:HAS_METHOD]->(fn)
        """
        with neo4j_client.get_session() as session:
            session.run(query, class_id=class_id, func_id=func_id)

    def link_class_inherits(
        self,
        child_class_id: str,
        parent_class_name: str,
        project_id: str = "",
        user_id: Optional[int] = None,
    ):
        parent_id = f"class_ref:{project_id}:{parent_class_name}" if project_id else f"class_ref:{parent_class_name}"
        query = """
        MATCH (child:Class {id: $child_id})
        MERGE (parent:Class {id: $parent_id})
        SET parent.name = $parent_name,
            parent.project_id = coalesce(parent.project_id, $project_id),
            parent.user_id = coalesce(parent.user_id, $user_id)
        MERGE (child)-[:INHERITS]->(parent)
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                child_id=child_class_id,
                parent_id=parent_id,
                parent_name=parent_class_name,
                project_id=project_id,
                user_id=user_id,
            )

    def link_file_imports_module(
        self,
        file_id: str,
        module_name: str,
        project_id: str = "",
        user_id: Optional[int] = None,
    ):
        module_id = f"module:{project_id}:{module_name}" if project_id else module_name
        query = """
        MATCH (f:File {id: $file_id})
        MERGE (m:Module {id: $module_id})
        SET m.name = $module_name,
            m.project_id = coalesce(m.project_id, $project_id),
            m.user_id = coalesce(m.user_id, $user_id)
        MERGE (f)-[:IMPORTS]->(m)
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                file_id=file_id,
                module_id=module_id,
                module_name=module_name,
                project_id=project_id,
                user_id=user_id,
            )

    def link_function_calls(
        self,
        caller_id: str,
        called_name: str,
        project_id: str = "",
        user_id: Optional[int] = None,
    ):
        called_id = f"func_ref:{project_id}:{called_name}" if project_id else f"func_ref:{called_name}"
        query = """
        MATCH (caller:Function {id: $caller_id})
        MERGE (called:Function {id: $called_id})
        SET called.name = $called_name,
            called.project_id = coalesce(called.project_id, $project_id),
            called.user_id = coalesce(called.user_id, $user_id)
        MERGE (caller)-[:CALLS]->(called)
        """
        with neo4j_client.get_session() as session:
            session.run(
                query,
                caller_id=caller_id,
                called_id=called_id,
                called_name=called_name,
                project_id=project_id,
                user_id=user_id,
            )

    def link_endpoint_to_function(self, endpoint_id: str, func_id: str):
        query = """
        MATCH (e:Endpoint {id: $endpoint_id}), (f:Function {id: $func_id})
        MERGE (e)-[:IMPLEMENTED_BY]->(f)
        """
        with neo4j_client.get_session() as session:
            session.run(query, endpoint_id=endpoint_id, func_id=func_id)

    def link_pr_to_repository(self, pr_id: str, repo_id: str):
        """Links a PullRequest to its target Repository."""
        query = """
        MATCH (pr:PullRequest {id: $pr_id}), (r:Repository {id: $repo_id})
        MERGE (pr)-[:TARGETS]->(r)
        """
        with neo4j_client.get_session() as session:
            session.run(query, pr_id=pr_id, repo_id=repo_id)

    def link_pr_to_file(self, pr_id: str, file_id: str):
        """Links a PullRequest to a File that it modifies."""
        query = """
        MATCH (pr:PullRequest {id: $pr_id}), (f:File {id: $file_id})
        MERGE (pr)-[:MODIFIES]->(f)
        """
        with neo4j_client.get_session() as session:
            session.run(query, pr_id=pr_id, file_id=file_id)
