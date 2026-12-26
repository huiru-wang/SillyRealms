export class WorldError extends Error {
  constructor(readonly code:string,readonly detail?:string) {super(code+(detail?' '+detail:''));}
}
