/** Branch deployments follow the checked ref even when GitHub has a different default branch. */
export function deploymentLinks(source: typeof __PAPERCLIP_BRANCH_SOURCE__) {
  const root = `https://github.com/${source?.repository ?? "paperclipai/paperclip"}`;
  const branch = source?.branch ?? "master";
  return {
    repository: source ? `${root}/tree/${branch}` : root,
    feedback: source ? `${root}/issues` : "https://paperclip.ing/feedback",
    history: `${root}/commits/${branch}`,
    tutorial: `${root}/blob/${branch}/doc/connections/SMOKE-LAB-TUTORIAL.md`,
    commit: (sha: string) => `${root}/commit/${encodeURIComponent(sha)}`,
  };
}

// Storybook, unmarked packages and isolated component tests retain stock links.
export const sourceLinks = deploymentLinks(
  typeof __PAPERCLIP_BRANCH_SOURCE__ === "undefined" ? null : __PAPERCLIP_BRANCH_SOURCE__,
);
