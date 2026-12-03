export function total(rows) { if (!rows.length) return 0; return rows.reduce((n,r)=>n+r.price*r.quantity,0); }
