const seatPositions=[[1,2],[1,3],[2,3],[3,3],[4,3],[5,3],[5,2],[5,1],[4,1],[3,1],[2,1],[1,1]];
const seatOrder:Record<number,number[]>={1:[0],2:[0,6],3:[0,4,8],4:[0,3,6,9],5:[0,2,5,7,10],6:[0,2,4,6,8,10],7:[0,1,3,5,6,8,10],8:[0,1,3,4,6,7,9,10],9:[0,1,2,4,5,6,8,9,11]};

export function pokerSeatPosition(count:number,index:number){
 const [gridRow,gridColumn]=seatPositions[seatOrder[count][index]];
 return {gridRow,gridColumn};
}

export function PokerChipStacks({amount}:{amount:number}){
 if(amount<=0)return null;
 let remaining=amount;
 const stacks=[100,25,5,1].flatMap(value=>{
  const count=Math.floor(remaining/value);
  remaining%=value;
  return count?[{value,layers:Math.min(8,count)}]:[];
 });
 return <div className="poker-value-stacks" aria-hidden="true">
  {stacks.map(({value,layers})=><div className="poker-value-stack" key={value} data-value={value} style={{height:16+(layers-1)*3}}>
   {Array.from({length:layers},(_,index)=><span className="poker-value-chip" key={index} style={{bottom:index*3}}>
    {index===layers-1&&<span className="poker-value-chip-number">{value}</span>}
   </span>)}
  </div>)}
 </div>;
}

export function PokerSeatTokens({dealer,smallBlind,bigBlind,allIn}:{dealer:boolean;smallBlind:boolean;bigBlind:boolean;allIn:boolean}){
 if(!dealer&&!smallBlind&&!bigBlind&&!allIn)return null;
 return <div className="poker-seat-tokens">
        {dealer&&<span className="poker-seat-token poker-token-dealer" role="img" aria-label="Dealer">D</span>}
        {smallBlind&&<span className="poker-seat-token poker-token-sb" role="img" aria-label="Small Blind">SB</span>}
        {bigBlind&&<span className="poker-seat-token poker-token-bb" role="img" aria-label="Big Blind">BB</span>}
        {allIn&&<span className="poker-seat-token poker-token-all-in" role="img" aria-label="All-in"><span>ALL<br/>IN</span></span>}
      </div>;
}
