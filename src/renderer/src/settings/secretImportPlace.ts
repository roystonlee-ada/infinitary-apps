/** The label of the project whose folder holds the file; none when it is outside every project. */
export function defaultPlace(
  path: string,
  projects: readonly { name: string; path: string }[],
): string {
  const slashed = path.replace(/\\/g, "/");
  const inside = projects
    .map((project) => ({
      name: project.name,
      root: project.path.replace(/\\/g, "/").replace(/\/+$/, ""),
    }))
    .filter((project) => project.root && slashed.startsWith(`${project.root}/`))
    .sort((a, b) => b.root.length - a.root.length);
  return inside[0]?.name ?? "";
}
