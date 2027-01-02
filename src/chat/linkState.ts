/** 连接器的状态，用在插件页和会话详情里，写法一样。 */
export const linkState={connected:'正常',degraded:'部分查不了',unavailable:'连不上',unconfigured:'还没配置'};
export type LinkState=keyof typeof linkState;

/** 连接器显示的名字；CRM、MES 是系统里的代号，写在旁边 */
const NAMES:Record<string,string>={CRM:'客户管理',MES:'生产系统'};

/** 每样能查的东西用大家看得懂的话说；新加的、还没写上的先显示原来的名字 */
const TOOLS:Record<string,[string,string]>={
  list_tables:['查有哪些资料','看系统里有哪些能查的内容'],describe_table:['看资料里有什么','每一样资料记了哪些项'],query_table:['查明细','按条件找出一条条记录'],query_sql:['按条件细查','几样资料合起来查'],query:['按条件细查','几样资料合起来查'],
  list_views:['查有哪些报表','看系统里整理好的报表'],describe_view:['看报表里有什么','每张报表有哪些项'],query_view:['查报表','从整理好的报表里找'],get_sync_status:['查更新时间','资料最近一次更新到什么时候'],
  query_performance:['查业绩','按人、部门和月份汇总'],ask_metric:['查常用数字','业绩、回款这些常看的数'],list_scenes:['查能问哪些事','整理好的常见问法'],ask_scene:['按常见问法查','用整理好的问法直接查'],person_annual_dept:['查人在哪个部门','每个人每年在哪个部门'],
  resolve_product:['找产品','按名字、型号找产品'],get_account_profile:['查客户','客户的基本情况'],get_customer_orders:['查客户订单','一个客户下过哪些单'],read_topic:['看查询说明','每样数字是怎么算的'],aggregate_query:['汇总','按条件加总、分组'],bigcustomer_history:['查大客户记录','大客户是什么时候定的'],
  get_mo_yield:['查良率','一张工单的良率'],get_production_summary:['查生产汇总','一段时间做了多少'],resolve_item:['找物料','按名字、编号找物料'],get_machine_output:['查机台产量','每台机器做了多少'],get_warehouse_efficiency:['查仓库效率','收货、发货的快慢'],get_item_catalog:['查物料清单','有哪些成品和物料'],
  get_check_wait_time:['查等检时间','等检验等了多久'],get_mo_time_chain:['查工单经过','每道工序什么时候做的'],get_qms_adjustment:['查品质调整','品质记录改过什么'],get_mo_status:['查工单进度','到哪道工序、还差多少'],get_running_mos:['查在做的工单','现在正在做哪些'],
};
export const toolText=(name:string)=>TOOLS[name.replace(/^(crm|mes)_/,'')]??[name,''];
/** 查不了的原因：一句话说清，原来的提示放在悬停里 */
export const toolTrouble=(reason='')=>/缺少/.test(reason)?'暂时查不了：返回的内容不完整':/参数定义/.test(reason)?'暂时查不了：查询的写法不对':/没有?完成|未完成/.test(reason)?'暂时查不了：没有等到回应':'暂时查不了：系统返回了错误';
/** 连接器卡片上写的：能查什么，和几句点了就能问的话 */
export const LINK_TELL:Record<string,{can:string;ask:readonly string[]}>={
  CRM:{can:'能查业绩、客户、订单、产品、常用数字',ask:['这个月业绩做到多少了','哪些客户三个月没下单了','帮我看看某个客户最近的订单']},
  MES:{can:'能查工单进度、机台产量、良率、仓库效率',ask:['现在在做的工单有哪些','这周哪台机器产量最低','某张工单做到哪一步了']},
};
export const WECOM_ASK=['我明天有哪些会','帮我找上周的会议纪要','建个待办，周五前交报价'] as const;
export const linkName=(name:string)=>NAMES[name]??name;
