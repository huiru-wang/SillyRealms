export class AppError extends Error {constructor(readonly code:string,readonly detail?:string){super(code);}}
