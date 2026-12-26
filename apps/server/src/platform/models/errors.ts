export type ErrorCode=string;
export class AppError extends Error {
  constructor(readonly code:ErrorCode,readonly detail?:string){super(code);}
}
