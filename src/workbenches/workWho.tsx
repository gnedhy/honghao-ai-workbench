import {UserAvatar} from '../components/UserAvatar';

/** 看谁的：全部、一个部门，或一个人 */
export type Who={kind:'all'}|{kind:'department';name:string}|{kind:'person';id:string;name:string};
export const EVERYONE:Who={kind:'all'};
export type Face={id:string;name:string;department:string;avatar?:number|null};
export const Head=({face}:{face:Face})=><UserAvatar className="wt-face" user={{id:face.id,display_name:face.name,avatar_id:face.avatar??null}}/>;
