# python3 edit.py <out.mp4> : joins out/c1..c7 with dissolves, captions and the end card
import subprocess,os,sys
X=8/24 # length of each dissolve
order=['c1','c2','c3','c4','c5','c6','c7']; N={c:len(os.listdir('out/'+c)) for c in order}; D={c:N[c]/24 for c in order}
caps={'c1':[('c1',.25,4.1)],'c2':[('c2',.4,D['c2']-.5)],'c3':[('c3',.2,D['c3']-.3)],'c4':[('c4',.4,D['c4']-.4)],'c5':[('c5a',.35,2.7),('c5b',3.05,5.8)],'c6':[('c6',1.25,D['c6']-.25)],'c7':[('c7',1.6,D['c7']+1)]}
a=['ffmpeg','-y','-v','error']; f=[]; k=0; idx={}
for c in order: a+=['-framerate','24','-i',f'out/{c}/%04d.jpg']; idx[c]=k; k+=1
for c in order:
  for n,s,e in caps[c]: a+=['-loop','1','-framerate','24','-t',f'{D[c]+.1:.3f}','-i',f'cap/{n}.png']; idx['cap'+n]=k; k+=1
a+=['-loop','1','-framerate','24','-i','cap/tag.png']; tag=k
for c in order:
  cur=f'[{idx[c]}:v]scale=1280:720:in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv444p,setsar=1'+(',tpad=stop_mode=clone:stop_duration=1.2' if c=='c7' else '')+f'[b{c}]'; f.append(cur); last=f'b{c}'
  for j,(n,s,e) in enumerate(caps[c]):
    f.append(f"[{idx['cap'+n]}:v]format=yuva444p,fade=in:st={s}:d=0.35:alpha=1"+(f",fade=out:st={e-.35:.3f}:d=0.35:alpha=1" if c!='c7' else '')+f'[k{n}]'); f.append(f'[{last}][k{n}]overlay=0:0:format=yuv444:eof_action=repeat[o{n}]'); last=f'o{n}'
  f.append(f'[{last}]trim=duration={D[c]+(1.2 if c=="c7" else 0):.4f},setpts=PTS-STARTPTS,fps=24,settb=1/24[v{c}]')
t=D['c1']; prev='vc1'
for c in order[1:]:
  f.append(f'[{prev}][v{c}]xfade=transition=fade:duration={X:.4f}:offset={t-X:.4f}[x{c}]'); prev='x'+c; t+=D[c]-X
t+=1.2; endtag=t-(D['c7']+1.2)+1.4
f.append(f"[{tag}:v]format=yuva444p,fade=out:st={endtag:.3f}:d=0.4:alpha=1[tg]"); f.append(f'[{prev}][tg]overlay=0:0:format=yuv444:shortest=0[z]'); f.append(f'[z]trim=duration={t:.4f},fade=out:st={t-.5:.3f}:d=0.5,format=yuv420p[out]')
a+=['-filter_complex',';'.join(f),'-map','[out]','-t',f'{t:.3f}','-c:v','libx264','-preset','slow','-crf','17','-profile:v','high','-pix_fmt','yuv420p','-r','24','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv','-movflags','+faststart',sys.argv[1]]
print('length',round(t,2),N); subprocess.run(a,check=True)
