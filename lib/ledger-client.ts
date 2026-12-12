export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function ledgerRequest<T>(parameters?:Record<string,unknown>, query="", signal?:AbortSignal):Promise<T> {
  const result = await fetch("/api/ledger"+query, parameters
    ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(parameters),signal}
    : {cache:"no-store",signal});
  const payload = await result.json().catch(()=>null) as (T & {message?:string}) | null;
  if (!result.ok || !payload) throw new ApiError(payload?.message || "เชื่อมต่อไม่ได้ ลองอีกครั้ง",result.status);
  return payload;
}

const formatter = new Intl.NumberFormat("en-US",{maximumFractionDigits:2});
export const money = (cents:number) => formatter.format(Math.abs(cents)/100);
export const signed = (cents:number) => (cents>0?"+":cents<0?"−":"")+money(cents);
export const tone = (cents:number) => cents>0?"pos":cents<0?"neg":"neutral";
