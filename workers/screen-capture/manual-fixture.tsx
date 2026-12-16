import React from 'react';
import { createRoot } from 'react-dom/client';
import { ScreenStudio } from '../../src/admin/ScreenStudio';
import type { CreativeClient } from '../../src/admin/creativeClient';

const client = {
  screenInfo: async () => ({enabled:true,narration:false,workerAvailable:false,recipes:[]}),
  screenRender: async (file:File, options:unknown) => {
    const response = await fetch('/__video_render', {method:'POST',body:file,headers:{'X-Video-Options':JSON.stringify(options)}});
    if(!response.ok) throw new Error('Synthetic render failed: '+await response.text());
    return new File([await response.blob()],'private-preview.mp4',{type:'video/mp4'});
  },
} as unknown as CreativeClient;

function Fixture(){
  const [used,setUsed]=React.useState(0);
  return <><ScreenStudio client={client} disabled={false} onUse={()=>setUsed(n=>n+1)} /><p data-testid="library-handoff">Handoffs: {used}</p></>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
