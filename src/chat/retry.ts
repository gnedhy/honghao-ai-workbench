// 网络不稳时单个文件可能下载失败，隔一会儿再试两次
export const retry=<T,>(load:()=>Promise<T>,times=2,wait=1500):Promise<T>=>load().catch(error=>{
  if(!times)throw error;
  return new Promise(done=>setTimeout(done,wait)).then(()=>retry(load,times-1,wait));
});
