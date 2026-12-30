/** 30 §4.4。传输十进制字符串，避免 JSON 数值截断。价格单位元，比例字段以百分数表示。 */
export type Amount = string;
export interface Item {
  readonly id: string;
  readonly itemCode: string;
  readonly itemName: string;
  readonly itemType: 'material' | 'sku';
  readonly unit: string;
  readonly qtyPrecision: number;
  readonly packSize: Amount;
  readonly safetyStock: Amount;
  readonly extAttrs?: Readonly<Record<string, string | number | boolean>>;
}
export interface Partner {
  readonly id: string;
  readonly name: string;
  readonly kind: 'customer' | 'supplier' | 'subcontractor';
}
export interface Stock {
  readonly onHand: Amount;
  readonly reserved: Amount;
  readonly safetyStock: Amount;
}
export interface Material {
  readonly itemId: string;
  readonly available: Amount;
  readonly packSize: Amount;
  readonly qtyPrecision: number;
  /** 服务端统一提供不含税的成本。零成本与未知严格区分。 */
  readonly inventoryCost?: Amount;
  readonly lastBuyPrice?: Amount;
  readonly standardCost?: Amount;
  readonly ruleLossPct: Amount;
}
export interface BomLine {
  readonly itemId: string;
  readonly qtyPerBase: Amount;
  readonly lossPct?: Amount;
  readonly overrideLossPct?: Amount;
}
export interface Bom {
  readonly baseQty: Amount;
  readonly lines: readonly BomLine[];
  readonly materials: readonly Material[];
}
interface QuoteBase {
  readonly qty: Amount;
  readonly salePrice: Amount;
  readonly taxPct: Amount;
  readonly marginFloorPct: Amount;
}
export interface ManufacturingQuote extends QuoteBase {
  readonly bom: Bom;
  readonly laborUnitCost: Amount;
  readonly otherUnitCost: Amount;
  readonly riskPct: Amount;
}
export interface TradeQuote extends QuoteBase {
  readonly itemCost: Amount | null;
}
export type QuoteInput = ManufacturingQuote | TradeQuote;
export interface PurchasePrice {
  readonly price: Amount;
  /** null 表示税口径待确认。 */
  readonly taxPct: Amount | null;
}
export interface PurchaseComparison {
  readonly offer: PurchasePrice;
  readonly sameSupplier?: PurchasePrice;
  readonly recent?: PurchasePrice;
  readonly warningPct: Amount;
}
export interface OrderLine {
  readonly itemId: string;
  readonly qty: Amount;
  readonly fulfilledQty: Amount;
  readonly unitPrice: Amount;
  readonly taxPct: Amount;
  readonly bomId?: string;
}
export interface BusinessDocument {
  readonly tenantId: string;
  readonly id: string;
  readonly contentVersion: number;
  readonly contentDigest: string;
  readonly rowVersion: number;
  readonly originUserId: string;
  readonly ownerUserId: string;
  readonly departmentId?: string;
}
export interface StockLine {
  readonly orderLineId?: string;
  readonly itemId: string;
  readonly warehouseCode: string;
  readonly qty: Amount;
  readonly direction: 'in' | 'out' | null; // 盘点无差异时为 null
  readonly bookQty?: Amount;
  readonly countedQty?: Amount;
  readonly batchNo?: string;
  readonly expiryDate?: string;
}

export interface Quotation extends BusinessDocument {
  readonly status:
    | 'draft'
    | 'pending_approval'
    | 'approved'
    | 'rejected'
    | 'superseded'
    | 'converted'
    | 'archived';
  readonly customerName: string;
  readonly quoteNo: string;
  readonly ruleVersionId?: string;
  readonly lines: readonly (QuoteInput & { readonly itemId: string })[];
}
export type Order = BusinessDocument & {
  readonly orderNo: string;
  readonly lines: readonly OrderLine[];
} & (
    | {
        readonly kind: 'sales_order';
        readonly quotationId?: string;
        readonly customerName: string;
        readonly status:
          | 'draft'
          | 'pending_approval'
          | 'rejected'
          | 'confirmed'
          | 'partial_shipped'
          | 'shipped'
          | 'closed'
          | 'cancelled';
      }
    | {
        readonly kind: 'purchase_order';
        readonly sourceSalesOrderId?: string;
        readonly supplierName: string;
        readonly status:
          | 'draft'
          | 'pending_approval'
          | 'rejected'
          | 'ordered'
          | 'partial_received'
          | 'received'
          | 'cancelled';
      }
  );
export interface Reservation {
  readonly salesOrderLineId: string;
  readonly itemId: string;
  readonly warehouseCode: string;
  readonly kind: 'finished' | 'material';
  readonly requiredQty: Amount;
  readonly heldQty: Amount;
  readonly consumedQty: Amount;
  readonly status: 'open' | 'fulfilled' | 'released';
}
export interface StockDocument extends BusinessDocument {
  readonly docType:
    'shipment' | 'receipt' | 'sale_return' | 'purchase_return' | 'assembly' | 'stocktake';
  readonly status: 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'posted' | 'reversed';
  readonly idempotencyKey: string;
  readonly fiscalPeriod: string;
  readonly lines: readonly StockLine[];
}
