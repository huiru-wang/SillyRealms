import {ZodError} from 'zod';
import type {Envelope} from '@sillyrealms/contracts/http';
export function ok<T>(data:T,status=200){
  return Response.json({success:true,data:data??null,errorCode:null,errorMessage:''} satisfies Envelope<T|null>,{status});
}
export function failure(error:unknown) {
  const name=error instanceof Error&&'code' in error&&typeof error.code==='string'?error.code:error instanceof Error?error.message:'';
  const code=error instanceof ZodError||error instanceof SyntaxError||error instanceof URIError?'INVALID_REQUEST':
    error instanceof Error&&error.name==='AbortError'?'CANCELLED':
    /^[A-Z][A-Z0-9_]*$/.test(name)?name:'INTERNAL_ERROR';
  const status=code==='INTERNAL_ERROR'?500:code==='SHUTDOWN'?503:/FORBIDDEN|DENIED|ORIGIN|BINDING/.test(code)?403:
    /NOT_FOUND|MISSING/.test(code)?404:/CONFLICT|IN_USE|BUSY|CONFIRMATION/.test(code)?409:code==='CANCELLED'?499:400;
  const field=error instanceof Error&&'packageField' in error?error.packageField:
    code==='INVALID_WORLD_CARD'&&error instanceof Error&&'path' in error&&typeof error.path==='string'?'world.json'+error.path.slice(1):null;
  const errorMessage=typeof field==='string'&&/^[\w.[\]/-]{1,300}$/.test(field)?code+' · '+field:code;
  return {status,body:{success:false,errorCode:code,errorMessage,data:null} satisfies Envelope<never>};
}
export function reject(error:unknown){
  const {status,body}=failure(error);
  return Response.json(body,{status});
}
