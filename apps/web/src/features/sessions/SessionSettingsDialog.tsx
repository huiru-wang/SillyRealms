import {PresetSelect} from '../presets/PresetSelect';
import {Modal} from '../../components/ui/Modal';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {Button} from '../../components/ui/Button';
import {Input} from '../../components/ui/Field';
import {Range} from '../../components/ui/Range';

type Props={
  title:string;agentId:string;onAgentChange:(id:string)=>void;
  fontSize:number;saving:boolean;disabled:boolean;canSave:boolean;
  onTitleChange:(value:string)=>void;
  onFontSizeChange:(value:number)=>void;onCancel:()=>void;onSave:()=>void;
};
export function SessionSettingsDialog(props:Props){
  useTranslation();
  return <Modal title={i18n.t("sessions:settings")} onClose={props.onCancel} onBeforeClose={()=>!props.saving} footer={<>
      <Button type="button" variant="secondary" onClick={props.onCancel}>{i18n.t("common:cancel")}</Button>
      <Button type="button" variant="primary" disabled={!props.canSave} onClick={props.onSave}>{props.saving?i18n.t("sessions:saving"):i18n.t("sessions:saveSettings")}</Button>
    </>}>
    <div className="host-session-settings">
      <fieldset className="host-settings-fields">
        <legend>{i18n.t("sessions:groupGeneral")}</legend>
        <label>{i18n.t("sessions:title")}<Input value={props.title} onChange={event=>props.onTitleChange(event.target.value)} maxLength={120} disabled={props.disabled}/></label>
        <div className="sr-field"><span className="sr-field-caption">{i18n.t("presets:preset")}</span><PresetSelect value={props.agentId} onChange={props.onAgentChange} disabled={props.disabled}/></div>
      </fieldset>
      <fieldset className="host-settings-fields">
        <legend>{i18n.t("sessions:groupReading")}</legend>
        <div className="host-reading-settings">
          <label id="host-reading-title" htmlFor="host-reading-font-size">{i18n.t("sessions:fontSize")}</label>
          <Range id="host-reading-font-size" aria-labelledby="host-reading-title" disabled={props.disabled} min={13} max={21} step={1}
            value={props.fontSize} onChange={event=>props.onFontSizeChange(Number(event.target.value))}
            aria-valuetext={props.fontSize+" " + i18n.t("sessions:pixels")}/>
          <span className="host-reading-preview" style={{fontSize:props.fontSize+'px'}}>{i18n.t("sessions:fontPreview")}</span>
        </div>
      </fieldset>
    </div>
  </Modal>;
}
