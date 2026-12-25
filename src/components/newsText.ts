/** 工作台 → 页面 → 没看过的条数。新工作台有了提醒就在 pageNewsOf 里加一行。 */
export type PageNews=Partial<Record<string,Record<string,number>>>;
/** 角标给读屏的说明。 */
export const newsText=(count?:number)=>count?`${count} 条新回复`:undefined;
