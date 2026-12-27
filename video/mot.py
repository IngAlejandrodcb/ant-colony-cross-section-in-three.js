# python3 mot.py [video] : looks for jumps and frozen frames
import subprocess,sys,numpy as np
w,h=320,180; raw=subprocess.run(['ffmpeg','-v','error','-i',sys.argv[1] if len(sys.argv)>1 else 'hormigas-x.mp4','-vf',f'scale={w}:{h}','-pix_fmt','gray','-f','rawvideo','-'],capture_output=True).stdout
F=np.frombuffer(raw,np.uint8).reshape(-1,h,w).astype(float); print(len(F))
d=np.abs(np.diff(F,axis=0)).mean((1,2)); b=F.mean((1,2))
for i in range(0,len(d),24): print(f'{i/24:5.1f}s diff max {d[i:i+24].max():5.1f} med {np.median(d[i:i+24]):4.1f} min {d[i:i+24].min():4.2f} bright {b[i:i+24].min():5.0f}-{b[i:i+24].max():4.0f}')
med=np.array([np.median(d[max(0,i-6):i+7]) for i in range(len(d))]); s=[(i,round(d[i],1),round(med[i],1)) for i in range(len(d)) if d[i]>2.2*med[i]+1.5]; print('spikes',s); print('frozen',[i for i in range(len(d)) if d[i]<.05])
