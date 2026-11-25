import {createHash,randomBytes,scrypt as scryptCb,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {Pool,PoolClient} from 'pg';
import {cookies} from 'next/headers';
import type {Role} from '@/lib/data';
const scrypt=promisify(scryptCb);
const SESSION_COOKIE='dinex_session';
const SESSION_SECONDS=8*60*60;
let pool:Pool|undefined;
export function db(){if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is not configured. Add it to .env.local.');return pool??=(new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSLMODE==='require'?{rejectUnauthorized:false}:undefined,max:10,idleTimeoutMillis:30000,connectionTimeoutMillis:5000}));}
export type AuthUser={id:string;username:string;displayName:string;role:Role;active:boolean;permissions:string[];authVersion:number};
export function safeUser(row:any):AuthUser{return{id:row.id,username:row.username,displayName:row.display_name,role:row.role,active:row.active,permissions:row.permissions||[],authVersion:row.auth_version};}
export function publicUser(user:AuthUser,businessName:string){return{id:user.id,username:user.username,name:user.displayName,role:user.role,active:user.active,permissions:user.permissions,businessName};}
export const roleRank:Record<Role,number>={staff:1,manager:2,admin:3,superadmin:4};
export function canManageRole(actor:Role,target:Role){return actor==='superadmin'||roleRank[target]<roleRank[actor];}
export async function hashPassword(password:string){const salt=randomBytes(16);const key=await scrypt(password,salt,64) as Buffer;return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;}
export async function verifyPassword(password:string,stored:string){try{const [scheme,saltHex,keyHex]=stored.split('$');if(scheme!=='scrypt')return false;const expected=Buffer.from(keyHex,'hex');const actual=await scrypt(password,Buffer.from(saltHex,'hex'),expected.length) as Buffer;return expected.length===actual.length&&timingSafeEqual(expected,actual)}catch{return false}}
export const tokenDigest=(token:string)=>createHash('sha256').update(token).digest('hex');
export async function createSession(user:AuthUser){const token=randomBytes(32).toString('base64url');const expiresAt=new Date(Date.now()+SESSION_SECONDS*1000);await db().query('INSERT INTO dinex_sessions(token_hash,user_id,auth_version,expires_at) VALUES($1,$2,$3,$4)',[tokenDigest(token),user.id,user.authVersion,expiresAt]);const jar=await cookies();jar.set(SESSION_COOKIE,token,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict',path:'/',expires:expiresAt});return token;}
export async function clearSessionCookie(){const jar=await cookies();jar.set(SESSION_COOKIE,'',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict',path:'/',maxAge:0});}
export async function hasSessionCookie(){return Boolean((await cookies()).get(SESSION_COOKIE)?.value);}
export async function currentUser(client:Pool|PoolClient=db()) {const token=(await cookies()).get(SESSION_COOKIE)?.value;if(!token)return null;const digest=tokenDigest(token);const {rows}=await client.query(`SELECT u.* FROM dinex_sessions s JOIN dinex_users u ON u.id=s.user_id AND u.auth_version=s.auth_version WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true`,[digest]);if(!rows[0])return null;void client.query('UPDATE dinex_sessions SET last_seen_at=now() WHERE token_hash=$1',[digest]).catch(()=>{});return safeUser(rows[0]);}
export async function revokeCurrentSession(){const token=(await cookies()).get(SESSION_COOKIE)?.value;if(token)await db().query('DELETE FROM dinex_sessions WHERE token_hash=$1',[tokenDigest(token)]);await clearSessionCookie();}
export function validPassword(v:unknown):v is string{return typeof v==='string'&&v.length>=8&&v.length<=128;}
export function validUsername(v:unknown):v is string{return typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{2,31}$/.test(v);}
export function sameOrigin(request:Request){const origin=request.headers.get('origin');return !origin||origin===new URL(request.url).origin;}
export async function jsonBody(request:Request){try{return await request.json()}catch{return null}}
