export type Envelope<T> = {success:true,errorCode:null,errorMessage:'',data:T}
  | {success:false,errorCode:string,errorMessage:string,data:null}
