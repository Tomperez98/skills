export const routes = [
  {
    method: "GET",
    path: "/v1/workspaces/:workspaceId",
    handler: ({ params, user, deps }) => {
      if (!user) return { status: 401, body: { error: { code: "unauthenticated", message: "sign in first" } } };
      if (!(params.workspaceId in deps.members)) {
        return { status: 404, body: { error: { code: "workspace_not_found", message: "no such workspace" } } };
      }
      return { status: 200, body: { id: params.workspaceId, members: deps.members[params.workspaceId].length } };
    },
  },
];
