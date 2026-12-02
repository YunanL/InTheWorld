function itemId(value) {
  if (value === null || value === undefined || value === -1) return null;
  if (typeof value === 'object') return value.id === -1 ? null : value.id;
  return value;
}
export function trimGrid(grid) {
  const rows = grid.map(row => row.map(itemId));
  while (rows.length && rows[0].every(x => x === null)) rows.shift();
  while (rows.length && rows.at(-1).every(x => x === null)) rows.pop();
  if (!rows.length) return [];
  while (rows.every(row => row[0] === null)) rows.forEach(row => row.shift());
  while (rows.every(row => row.at(-1) === null)) rows.forEach(row => row.pop());
  return rows;
}
export function matchesTrial(recipe, grid) {
  const trial = trimGrid(grid);
  if (!trial.length) return false;
  if (recipe.inShape) {
    const shape = trimGrid(recipe.inShape);
    return JSON.stringify(trial) === JSON.stringify(shape) ||
      JSON.stringify(trial) === JSON.stringify(shape.map(row => [...row].reverse()));
  }
  if (recipe.ingredients) {
    const ids = trial.flat().filter(x => x !== null).sort((a, b) => a - b);
    return JSON.stringify(ids) === JSON.stringify(recipe.ingredients.map(itemId).filter(x => x !== null).sort((a, b) => a - b));
  }
  return false;
}
// Hidden physical rules: callers submit inputs, never a desired output name.
// This table is never sent to a model or included in an action result.
export function findTrial(recipes, grid) {
  for (const candidates of Object.values(recipes)) {
    for (const recipe of candidates) if (matchesTrial(recipe, grid)) return recipe;
  }
  return null;
}
export function validateGrid(grid, store, inventory, tableAvailable) {
  if (!Array.isArray(grid) || ![2, 3].includes(grid.length) || grid.some(row => !Array.isArray(row) || row.length !== grid.length)) {
    throw new Error('实验必须提供2×2方格，或在附近工作表面上提供3×3方格。');
  }
  if (grid.length === 3 && !tableAvailable) throw new Error('身边没有可用的大型组合表面。');
  const required = new Map();
  const resolved = grid.map(row => row.map(token => {
    if (token === null) return null;
    const object = store.resolveObject(token);
    if (!object) throw new Error('只能使用自己已接触到的物件标记。');
    required.set(object.type, (required.get(object.type) || 0) + 1);
    return object.type;
  }));
  for (const [type, count] of required) {
    if (inventory.filter(item => item.type === type).reduce((sum, item) => sum + item.count, 0) < count) throw new Error('携带的材料不足。');
  }
  return resolved;
}
