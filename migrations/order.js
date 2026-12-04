export function sortMigrationFiles(names) {
  return [...names].sort((left, right) => {
    const leftNumber = Number(/^(\d+)/.exec(left)?.[1] || 0);
    const rightNumber = Number(/^(\d+)/.exec(right)?.[1] || 0);
    return leftNumber - rightNumber || left.localeCompare(right);
  });
}
