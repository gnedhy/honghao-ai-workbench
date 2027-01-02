/** 从项目页去资料库时，直接打开那个项目的文件夹 */
let wanted:string|null=null;
export const openLibraryFolder=(project:string)=>{wanted=project;};
export const takeLibraryFolder=()=>{const project=wanted;wanted=null;return project;};
