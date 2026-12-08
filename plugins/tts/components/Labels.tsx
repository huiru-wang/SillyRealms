import React from 'react';

const copy = {
  parameters:['配置参数','Profile settings','設定項目'], savedProfiles:['已保存的配置','Saved profiles','保存済みの設定'],
  emptyProfiles:['暂无已保存的配置','No saved profiles yet','保存済みの設定はありません'],
  profiles:['语音配置','Voice profiles','音声設定'], create:['新建配置','New profile','新規作成'],
  name:['配置名称','Profile name','設定名'], model:['模型连接','Model connection','モデル接続'],
  choose:['请选择','Select…','選択してください'], missing:['需重新绑定','Rebind required','再設定が必要です'],
  voice:['音色','Voice','声'], language:['语言','Language','言語'], speed:['语速','Speech rate','話速'],
  style:['声音描述','Voice description','声の説明'], options:['模型扩展参数（JSON）','Model options (JSON)','モデルオプション（JSON）'],
  invalid:['请检查必填项和参数格式','Check required fields and parameter formats','必須項目とパラメーターを確認してください'],
  noModels:['请先在「模型」页添加语音合成连接','Add a speech connection on the Models page first','「モデル」で音声合成の接続を追加してください'],
  reference:['此型号需要参考音频，无法用于本页配置','This model requires reference audio','このモデルには参照音声が必要です'],
  save:['保存配置','Save profile','設定を保存'], remove:['删除配置','Delete profile','設定を削除'],
  confirm:['确认删除','Confirm deletion','削除を確定'], cancel:['取消','Cancel','キャンセル'],
  test:['试听文本','Test text','試聴テキスト'], sample:['下一站是码头。','The next stop is the harbour.','次は港です。'],
  play:['播放','Play','再生'], preview:['试听','Audition','試聴'], stop:['停止','Stop','停止'],
  replay:['重播','Replay','もう一度再生'], unblock:['点击播放','Click to play','クリックして再生'],
  waiting:['正在合成','Synthesizing','合成中'], refresh:['刷新','Refresh','更新'],
  saved:['配置已保存','Profile saved','設定を保存しました'], loading:['加载中','Loading','読み込み中'],
};
function subscribe(fn) {
  const observer = new MutationObserver(fn);
  observer.observe(document.documentElement, {attributes:true, attributeFilter:['lang']});
  return () => observer.disconnect();
}
export default function useLabels() {
  const lang = React.useSyncExternalStore(subscribe, () => document.documentElement.lang);
  return key => copy[key][lang.startsWith('ja') ? 2 : lang.startsWith('en') ? 1 : 0];
}
