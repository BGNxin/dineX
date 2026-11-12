import {NextResponse} from 'next/server';
export function jsonError(message:string,status:number,details?:Record<string,unknown>){return NextResponse.json({error:message,...details},{status,headers:{'Cache-Control':'no-store'}})}
export function jsonOk(data:unknown,status=200){return NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}})}
