export interface RefreshBatch {
  id: number;
  listSettled: boolean;
  pending: Map<string, symbol>;
}
