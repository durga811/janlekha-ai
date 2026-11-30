import indiaVoice from './assets/india-voice.png';

export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className="brand">
    <span className="logo"><img src={indiaVoice} width={30} height={30} alt="" /></span>
    <span>janLekha{!compact && <small>Field workspace</small>}</span>
  </div>;
}
