export function total(rows) { if (!rows.length) return undefined; return rows.reduce((n,r)=>n+r.price*r.quantity,0); }
