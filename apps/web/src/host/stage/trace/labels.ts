import {useText} from '../../../ui/index.js';
import type {NodeStatus,Phase,Source} from '@sillyrealms/contracts/observation';
import type {NodeInfo} from '@sillyrealms/contracts/trace';

export function useLabels(){
  const t=useText();
  const status:Record<NodeStatus,string>={
    partialFailure:t('部分失败','Partial failure','一部失敗'),
    running:t('执行中','Running','実行中'),completed:t('完成','Completed','完了'),failed:t('失败','Failed','失敗'),
    cancelled:t('取消','Cancelled','キャンセル'),stopped:t('停止','Stopped','停止')
  };
  const stage:Record<Phase,string>={
    initialize:t('执行初始化','Initialize','初期化'),context:t('上下文组装','Build context','コンテキスト構築'),
    accept:t('用户消息提交','Commit user message','入力を保存'),tools:t('工具准备','Prepare tools','ツールの準備'),
    budget:t('上下文预算计算','Context budget','コンテキスト予算'),compact:t('上下文压缩','Compact context','コンテキスト圧縮'),
    model:t('模型请求','Model request','モデルリクエスト'),assistant:t('助手消息提交','Commit reply','応答を保存'),
    tool:t('工具调用','Tool call','ツール実行'),toolResult:t('工具结果提交','Commit tool result','ツール結果を保存'),
    settle:t('执行结算','Finalize','実行結果'),hook:'Hook',implementation:t('实现者','Handler','実装者')
  };
  const parts:Record<string,string>={
    input:t('输入','Input','入力'),result:t('执行结果','Result','実行結果'),error:t('异常','Error','エラー'),
    assembled:t('最终上下文','Final context','最終コンテキスト'),
    parameters:t('参数','Parameters','パラメータ'),history:t('历史范围','History','履歴'),
    selection:t('执行配置','Configuration','実行設定'),instructions:t('指令渲染','Instructions','指示'),
    variables:t('变量','Variables','変数'),request:t('原始请求','Raw request','元のリクエスト'),
    settlement:t('状态结算','State settlement','状態の反映'),events:t('通知结果','Notifications','通知結果'),
    response:t('原始响应','Raw events','元の応答'),http:'HTTP',output:t('输出','Output','出力')
  };
  function title(node:NodeInfo){
    const {kind,meta}=node;
    if(kind==='implementation')return meta.participant?.name??stage[kind];
    if(kind==='model')return stage.model+' #'+meta.index;
    return meta.name??stage[kind];
  }
  const source=(s:Source)=>s.kind==='platform'?t('平台输入','Platform','プラットフォーム'):
    s.kind==='world'?t('世界组件','World component','ワールドコンポーネント'):s.name;
  return {t,title,status,parts,source};
}
export function duration(start:number,end:number|null){
  const ms=(end??Date.now())-start;
  return ms<1000?ms+'ms':(ms/1000).toFixed(2)+'s';
}
