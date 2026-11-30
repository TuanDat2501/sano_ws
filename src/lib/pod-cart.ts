import 'server-only';
import {cookies} from 'next/headers';
import {jwtVerify} from 'jose';
import {prisma} from '@/lib/prisma';
export const sizeList=(v:unknown):string[]=>Array.isArray(v)?[...new Set(v.filter((s):s is string=>typeof s==='string'&&!!s.trim()))]:[];
export async function currentCustomer(){const c=await cookies();const token=c.get('admin_token')?.value;const secret=process.env.JWT_SECRET;if(!token||!secret)return null;try{const {payload}=await jwtVerify(token,new TextEncoder().encode(secret),{algorithms:['HS256']});if(typeof payload.id!=='string')return null;return await prisma.user.findUnique({where:{id:payload.id},select:{id:true,email:true,address:true}})}catch{return null}}
export async function currentCart(){const c=await cookies();const user=await currentCustomer();const sessionId=c.get('cart_session')?.value;const cart=sessionId?await prisma.cart.findUnique({where:{sessionId}}):null;return {c,user,cart:cart&&(!cart.userId||cart.userId===user?.id)?cart:null}}
export function customPrice(basePrice:number){return basePrice} // Giá phôi tạm tính; chưa có bảng phí in.
export function publicArtwork(v:string|null|undefined){return !!v&&(/^https:\/\//i.test(v)||/^data:image\/(png|jpeg|webp);base64,/i.test(v))}
