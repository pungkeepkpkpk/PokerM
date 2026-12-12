const pokerSoundFiles={
  fold:"/poker-audio/fold-failure.mp3",
  cash:"/poker-audio/raise-register.mp3",
} as const;

type PokerSound=keyof typeof pokerSoundFiles;
export type PokerSoundBuffers=Record<PokerSound,AudioBuffer>;

export async function loadPokerSounds(context:AudioContext):Promise<PokerSoundBuffers> {
  async function decode(file:string){
    const response=await fetch(file);
    if(!response.ok)throw new Error("Could not load Poker sound");
    return context.decodeAudioData(await response.arrayBuffer());
  }
  const [fold,cash]=await Promise.all([decode(pokerSoundFiles.fold),decode(pokerSoundFiles.cash)]);
  return {fold,cash};
}

export function playPokerSound(context:AudioContext,output:AudioNode,buffer:AudioBuffer,delay:number) {
  if(context.state!=="running")return;
  const source=context.createBufferSource();
  source.buffer=buffer;
  source.connect(output);
  source.start(context.currentTime+delay);
}
