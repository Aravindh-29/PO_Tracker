export function adminDisplayName({ name, username }: { name: string; username: string }) {
  const saved = name.trim();
  if (saved && (saved !== username || !username.includes("@"))) return saved;

  // Older email accounts stored their sign-in address in the name column.
  const handle = username.split("@")[0];
  return handle.charAt(0).toUpperCase() + handle.slice(1);
}
