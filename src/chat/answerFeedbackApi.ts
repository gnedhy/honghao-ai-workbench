import {fetchJson,workspaceJson} from '../api';
export type Rating={vote:'up'|'down'|null;reason:string;note:string};
export async function feedbackRequest<T>(path:string,signal?:AbortSignal,value?:Rating):Promise<T>{
 return fetchJson<T>('/api/feedback/answers'+path,{signal,...(value&&workspaceJson('PUT',value))});
}
