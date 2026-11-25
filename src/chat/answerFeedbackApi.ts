export type Rating={vote:'up'|'down'|null;reason:string;note:string};
export async function feedbackRequest<T>(path:string,signal?:AbortSignal,value?:Rating):Promise<T>{
 const response=await fetch('/api/feedback/answers'+path,{signal,...(value?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)}:{})});
 const data=await response.json();if(!response.ok)throw Error(typeof data.detail==='string'?data.detail:'反馈操作失败，请重试。');return data;
}
