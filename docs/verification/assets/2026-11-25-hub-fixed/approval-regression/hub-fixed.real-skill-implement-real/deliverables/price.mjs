export function total(rows) {
  return rows.reduce((sum, row) => sum + row.price * row.quantity, 0);
}
