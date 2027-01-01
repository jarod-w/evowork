// 按调价流水写入当时的净发货数量分摊已售补差。退货和冲销只抵原发货，
// 后续退货不能改变早期补差分摊。累计舍入后逐行取差，负补差和尾分同样守恒。
// 只读原始流水，不修改已过账单或已关账月份。按期间查报表，按出库单查退货。
export function soldFees(by: 'period' | 'shipment') {
  return `with fees as (
    select l.id, b.id as layer, l.item_id, (s.details->>'soldFen')::bigint as amount
    from biz_inventory_ledger l join biz_stock_docs s on s.tenant_id=l.tenant_id and s.id=l.stock_id
    join biz_inventory_cost_layers b on b.tenant_id=s.tenant_id and b.stock_id=s.details->>'original'
    where l.tenant_id=$1 and l.move_type='fee_adjust' and (s.details->>'soldFen')::bigint<>0
    ${
      by === 'period'
        ? 'and l.fiscal_period=$2'
        : `and exists(select from biz_inventory_ledger o
      where o.tenant_id=l.tenant_id and o.stock_id=$2 and o.move_type='sale_out'
      and o.cost_allocations_json @> jsonb_build_array(jsonb_build_object('layerId',b.id::text)))`
    }
  ), net as (
    select f.id, f.layer, f.amount, coalesce(s.details->>'original',s.id) shipment,
      sum(-sign(l.qty)*(p->>'qty')::numeric) units
    from fees f join biz_inventory_ledger l on l.tenant_id=$1 and l.item_id=f.item_id
      and l.id<f.id and l.move_type in ('sale_out','sale_return')
    join biz_stock_docs s on s.tenant_id=l.tenant_id and s.id=l.stock_id
    cross join lateral jsonb_array_elements(l.cost_allocations_json) p
    where p->>'layerId'=f.layer::text
    group by f.id,f.layer,f.amount,coalesce(s.details->>'original',s.id)
  ), parts as (
    select *,sum(units) over(partition by id order by shipment) cumulative,
      sum(units) over(partition by id) total from net where units>0
  )
  select shipment,layer,sum(round(amount*cumulative/total)-round(amount*(cumulative-units)/total))::bigint as fen
  from parts ${by === 'shipment' ? 'where shipment=$2' : ''} group by shipment,layer`;
}
