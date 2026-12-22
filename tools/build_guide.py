from pathlib import Path
from reportlab.graphics.barcode import qrencoder as q
import re

store='https://apps.apple.com/kr/app/netbird-p2p-vpn/id6469329339'
import argparse, json
parser = argparse.ArgumentParser()
parser.add_argument('config', type=Path)
parser.add_argument('--output', type=Path, default=Path('private/guide.html'))
args = parser.parse_args()
config = json.loads(args.config.read_text(encoding='utf-8-sig'))
host = config.get('name', '')
if not re.fullmatch(r'[a-z0-9-]{1,40}\.lancert\.dev', host):
    parser.error('Check the local NetBird configuration')
remote='https://'+host+':8443/'
doc='https://'+('go.' if config.get('ipv4') else '')+host+':8443/doctor'
local='http://127.0.0.1:19482/'
out=args.output
out.parent.mkdir(parents=True, exist_ok=True)

def makeqr(url,label):
    qr=q.QRCode(7 if len(url)>60 else 5,q.QRErrorCorrectLevel.Q)
    qr.addData(q.QR8bitByte(url))
    mask=qr.getBestMaskPattern()
    qr.makeImpl(False,mask)
    n=qr.moduleCount+8
    path=''
    for y,row in enumerate(qr.modules,4):
        for m in re.finditer(r'1+', ''.join('1' if dark else '0' for dark in row)):
            w=m.end()-m.start()
            path+=f'M{m.start()+4} {y}h{w}v1h-{w}z'
    # Reconstruct the displayed pixels from SVG runs and read byte mode data.
    bits=set()
    for x,y,w,back in re.findall(r'M(\d+) (\d+)h(\d+)v1h-(\d+)z',path):
        assert w==back
        for k in range(int(w)):
            bits.add((int(x)+k-4,int(y)-4))
    invert=q.QRUtil.getMask(mask)
    encoded=''.join(str(int(((x,y) in bits)^invert(y,x))) for x,y in qr.dataPosIterator())
    sizes=[block.dataCount for block in q.QRRSBlock.getRSBlocks(qr.version,qr.errorCorrectLevel)]
    arrays=['']*len(sizes)
    for i in range(max(sizes)):
        for idx,s in enumerate(sizes):
            if i<s:
                arrays[idx]+=encoded[:8]
                encoded=encoded[8:]
    raw=''.join(arrays)
    assert raw[:4]=='0100'
    length=int(raw[4:12],2)
    assert bytes(int(raw[i:i+8],2) for i in range(12,12+length*8,8)).decode()==url
    print('Verified SVG payload',url)
    return f'<a class="qr" href="{url}" aria-label="{label}"><svg role="img" aria-label="{label} QR 코드" viewBox="0 0 {n} {n}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges"><rect width="{n}" height="{n}" fill="white"/><path fill="#081913" d="{path}"/></svg></a>'

html='''<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta http-equiv="x-dns-prefetch-control" content="off">
<title>르샤인 두피센터 | 두피 촬영 사진 접수와 기기 등록</title>
<style>
*{box-sizing:border-box}html{color:#213c35;background:#ebf0ed;font:16px/1.65 "Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif;word-break:keep-all;overflow-wrap:anywhere}
body,h1,h2,h3,p,ol,dl,dd{margin:0}
main{max-width:864px;margin:0 auto;padding:16px}
.sheet{background:#fff;padding:36px 44px 30px;margin:12px 0 28px;border-radius:12px;box-shadow:0 6px 26px #16342c0a}
a{color:#006349;text-underline-offset:3px;text-decoration-thickness:1px}
a:hover{color:#003d2c}a:focus-visible{outline:3px solid #bc751a;outline-offset:3px}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:.6em;flex-wrap:wrap;font-size:.84em}
header{padding-bottom:11px;border-bottom:2px solid #145d49}
.brand{font-family:Georgia,serif;font-size:1.44em;letter-spacing:.14em;color:#154936;font-weight:bold}
header span{font-weight:700;color:#386053}
h1{margin:22px 0 8px;font-size:2em;line-height:1.3;letter-spacing:-.05em;color:#113d30}
h2{font-size:1.2em;margin:20px 0 8px;line-height:1.4;letter-spacing:-.03em;color:#153e31}
h3{font-size:1.04em;line-height:1.45;margin-bottom:6px;color:#164e3d}
strong,b{font-weight:700;color:#143d30}
.lead{color:#425d54;font-size:.97em}
.notice{margin-top:15px;padding:10px 14px;background:#fdf5df;border-left:3px solid #bc751a;color:#674212;font-size:.92em}
.notice strong{color:inherit}
.sites{border-top:1px solid #9bb5aa}
.sites>div,.help>div{display:grid;grid-template-columns:9.5em minmax(0,1fr);gap:1em;border-bottom:1px solid #dae5df;padding:10px 0;align-items:baseline}
dt{font-weight:700}
.sites a{font:600 .98em/1.5 "Segoe UI",Arial,sans-serif}
.bodycopy,small{color:#456056;font-size:.9em}
small{display:block;margin-top:3px}
.step{display:grid;grid-template-columns:minmax(0,1fr) 135px;align-items:center;gap:16px;border-top:1px solid #d4e2db;padding:10px 0}
.step .url{display:block;font:600 .95em/1.4 "Segoe UI",Arial,sans-serif;margin-top:7px}
.qr{display:block;background:white;border:1px solid #d9e4df;border-radius:7px;width:100%}
.qr svg{display:block;width:100%;height:auto}
.how{padding:14px 18px;background:#eef5f1;border:1px solid #d9e6df;border-radius:8px;margin-top:10px}
.how h2{margin:0 0 6px}
.how p+p{margin-top:4px}
code{font-family:Consolas,monospace;font-size:1em;color:#164e3d;font-weight:bold}
ol{list-style:none;padding:0;counter-reset:steps}
li{position:relative;padding:13px 0 13px 44px;counter-increment:steps;border-bottom:1px solid #d4e2db}
li:before{content:counter(steps,decimal-leading-zero);position:absolute;left:0;top:10px;color:#32705c;font:italic 1.52em/1.25 Georgia,serif}
li p+p{margin-top:7px}
.rule{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;border:1px solid #bfd6ca;background:#f0f6f3;border-radius:6px;margin:8px 0;padding:9px 14px;color:#164e3d;font-size:.94em;font-weight:700}
.help{font-size:.9em;border-top:1px solid #9bb5aa}
footer{margin-top:19px;padding-top:10px;border-top:1px solid #9bb5aa;color:#466255}
footer nav{display:flex;gap:5px 15px;flex-wrap:wrap}
footer span{font:600 1em "Segoe UI",sans-serif;letter-spacing:.06em}
@media screen and (max-width:660px){
html{font-size:15px}main{padding:0}.sheet{margin:0 0 14px;padding:22px 18px;border-radius:0}
h1{font-size:1.7em}.sites>div,.help>div{grid-template-columns:1fr;gap:3px}.step{grid-template-columns:1fr;gap:9px;padding:15px 0}.qr{width:154px;justify-self:center}
li{padding-left:33px}li:before{font-size:1.25em;top:13px}.rule{flex-direction:column;align-items:flex-start}
}
@page{size:A4 portrait;margin:13mm 15mm}
@media print{
html{font-size:10.2pt;line-height:1.5;background:white;color:#1b312a;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main,.sheet{border-radius:0;margin:0;padding:0;box-shadow:none;max-width:none}
.sheet+.sheet{break-before:page}header{padding-bottom:7px}h1{margin:16px 0 7px}h2{margin:15px 0 6px}
.step{grid-template-columns:minmax(0,1fr) 34mm;gap:5mm;padding:7px 0}
.sites>div,.help>div{padding:7px 0}.notice{margin-top:10px;padding:8px 12px}
li{padding:9px 0 9px 40px}li:before{top:7px}.rule{padding:6px 10px}
footer{margin-top:14px;font-size:9pt}.how{padding:11px 14px}
li,.step,.notice,.how,footer{break-inside:avoid}
}
</style>
</head>
<body><main>
<article class="sheet" id="start">
<header><div class="brand">LESHINE</div><span>르샤인 두피센터　/　직원용</span></header>
<h1>두피 진단 화면 열기</h1>
<p class="lead">서버 PC에서는 바로 접속합니다. 다른 기기는 <a href="#admin">관리자 초대와 기기 등록</a>, NetBird 연결이 필요합니다.</p>
<p class="notice"><strong>개인 계정을 사용하세요.</strong> 사진 열람이 기록됩니다. 환자 사진은 병원에서 처리 근거와 사용 목적을 확인한 뒤 사용하세요.</p>
<h2>상담실에서 접속하기</h2>
<dl class="sites">
<div><dt>서버 PC <code>서버 기기</code></dt><dd><a href="@@LOCAL@@">@@LOCAL@@</a><small>서버 PC에서만 열립니다. 첫 상담실 담당자 아이디는 <code>staff01</code>입니다.</small></dd></div>
<div><dt>별도 상담실 PC</dt><dd><a href="@@REMOTE@@">@@REMOTE@@</a><small>병원 초대를 수락하고 <a href="https://docs.netbird.io/get-started/install/windows">Windows용 NetBird</a>를 연결하세요. 관리자가 이 PC를 등록하면 본인에게 배정된 계정으로 로그인하세요.</small></dd></div>
</dl>
<h2>원장님 iPhone 연결하기</h2>
<section class="step">
<div><h3>① NetBird에서 연결 상태 확인하기</h3>
<p>앱이 이미 있으면 Connect를 누르세요. 설치가 필요하면 첫 번째 QR 코드로 <a href="@@STORE@@">NetBird P2P VPN</a>을 설치하거나 업데이트하세요. 초대받은 계정으로 로그인하고 VPN 구성을 허용한 뒤 <b>Connect</b>를 누르세요.</p>
<small>관리자에게 iPhone 등록을 요청하세요. 등록 전에는 두 번째 주소가 열리지 않습니다.</small></div>
@@FIRST@@
</section>
<section class="step">
<div><h3>② 등록 후 원장님 화면을 홈 화면에 추가하기</h3>
<p>두 번째 QR 코드를 Safari로 여세요. <b>공유 → 홈 화면에 추가</b>를 누르고, ‘웹 앱으로 열기’가 보이면 켠 뒤 <b>추가</b>를 선택하세요.</p>
<a class="url" href="@@DOC@@">@@DOC@@</a>
<small>QR 코드에는 주소만 담겨 있습니다.</small></div>
@@SECOND@@
</section>
<div class="how"><h3>③ 홈 화면의 ‘르샤인 CRM’에서 알림 켜기</h3>
<p>원장 개인 계정으로 로그인하고 <b>모바일 알림 설정</b>을 여세요. <b>번호 등록 → 이 기기 알림 켜기</b>를 누르고 알림을 허용하세요. <b>테스트 알림 보내기</b>를 누른 후 iPhone에 도착한 알림을 열어 <b>수신 확인</b>을 누르세요.</p></div>
<h2>두 화면에서 같은 요청이 보이는지 확인하기</h2>
<p class="bodycopy"><b>두피 진단 시작 → 파일 선택 → 두피 진단 → 서버 저장 및 원장님 요청</b>을 누르세요. 원장님은 접수번호와 사진을 대조하고 소견과 점수 3개를 입력해 확정하세요. 결과는 상담실에 표시됩니다.</p>
<small>사진 사본은 서버에 저장됩니다. 촬영 프로그램의 원본은 자동 삭제되지 않습니다. 자리를 비울 때 로그아웃하세요.</small>
<footer><nav><a href="#admin">관리자 설정으로 이동</a><a href="https://support.apple.com/ko-kr/guide/iphone/iphea86e5236/ios">Apple 홈 화면 안내</a><a href="https://docs.netbird.io/get-started/install/ios">NetBird iPhone 안내</a></nav><span>01 / 02</span></footer>
</article>
<article class="sheet" id="admin">
<header><div class="brand">LESHINE</div><span>르샤인 두피센터　/　관리자용</span></header>
<h1>직원 기기 등록하기</h1>
<p class="lead">컴퓨터를 한 대씩 추가합니다. 이미 등록한 아이폰과 PC의 정보는 유지합니다.</p>
<ol>
<li><h3>직원별 계정으로 초대하기</h3>
<p><a href="https://app.netbird.io/">NetBird 관리 화면</a>에서 <code>서버 기기</code>가 있는 병원 네트워크를 확인하세요. <b>Users → Invite User</b>에서 원장과 상담실 직원의 이메일로 각각 초대하세요.</p>
<small>직원은 초대를 수락한 뒤 NetBird에 로그인합니다. CRM 아이디는 두피 진단 화면에서만 사용하세요.</small></li>
<li><h3>허용할 기기와 연결 범위 정하기</h3>
<p><b>Peers</b>에서 기기 이름과 소유자를 확인하세요. <b>Groups</b>에서 승인한 상담실 PC와 iPhone을 직원 그룹에, <code>서버 기기</code>만 서버 그룹에 넣으세요.</p>
<p><b>Networking → Access Control → Policies</b>에서 아래 조건으로 단방향 허용 규칙을 만드세요.</p>
<div class="rule"><span>출발　직원 그룹</span><span>→　도착　서버 그룹</span><span>TCP　8443만 허용</span></div>
<p class="bodycopy">새로 만든 병원 전용망에서만 위 규칙을 저장하고 확인한 뒤 전체 기기 간 연결을 허용하는 <b>Default</b>를 끄세요. 기존 업무망은 다른 서비스에 영향이 없도록 네트워크 담당자와 함께 설정하세요.</p></li>
<li><h3>서버 PC의 자동 연결 유지하기</h3>
<p><b>Peers → 서버 기기 → Session Expiration</b>을 서버 한 대에서만 끄세요. 서버 전원과 인터넷을 연결하고 절전 모드는 끄세요. 화면은 잠가도 됩니다.</p></li>
<li><h3>서버 PC에서 승인할 기기 선택하기</h3>
<p>진행 중인 업무를 마친 뒤 서버 관리자와 함께 <b>Windows 설치 안내서</b>의 기기 등록 절차를 따르세요.</p>
<p>서버의 <b>Add-Device.ps1</b>에서 기기 이름과 용도를 확인하세요. 원장 기기로 등록하면 상담실 계정을 추가하지 않습니다.</p>
<small>계정 배정과 중지, 날짜별 기록 확인은 <b>manage.ps1</b>을 사용하세요.</small></li>
</ol>
<h2>연결이 안 될 때</h2>
<dl class="help">
<div><dt>접속이 안 될 때</dt><dd>서버 PC에서 <b>NetBird-Access.ps1</b>를 실행하세요. <a href="@@LOCAL@@">로컬 화면</a>만 열리면 기기 등록과 NetBird 연결, <b>IPv6</b> 활성화 여부를 확인하세요. 인증서 경고가 나타나면 접속을 중단하세요.</dd></div>
<div><dt>휴대폰 알림이 안 옴</dt><dd>홈 화면 아이콘에서 로그인했는지, iPhone 알림이 허용됐는지 확인하세요. Wi-Fi를 끄고 NetBird를 연결한 채 LTE·5G에서도 새 요청과 테스트 알림을 확인하세요.</dd></div>
</dl>
<p class="bodycopy" style="margin-top:12px"><b>서버 관리</b>　<a href="https://lancert.dev/">Lancert</a>가 무작위로 배정한 이름은 공개 DNS에 등록됩니다. 인터넷에 포트를 열지 않고 NetBird에서 등록한 기기만 접속을 허용합니다. 매일 오전 4시 30분에 인증서 갱신이 필요한지 확인합니다.</p>
<footer><nav><a href="https://docs.netbird.io/manage/team/add-users-to-your-network">직원 초대</a><a href="https://docs.netbird.io/manage/access-control/manage-network-access">접근 정책</a><a href="https://docs.netbird.io/manage/settings/enforce-periodic-user-authentication">세션 만료</a><a href="https://docs.netbird.io/manage/settings/ipv6">IPv6 설정</a><a href="#start">접속 안내로 이동</a></nav><span>02 / 02</span></footer>
</article>
</main></body></html>
'''
for label,sub in dict(STORE=store,REMOTE=remote,DOC=doc,LOCAL=local,FIRST=makeqr(store,'iPhone에 NetBird 설치'),SECOND=makeqr(doc,'등록한 iPhone에서 원장님 화면 열기')).items():
    html=html.replace('@@'+label+'@@',sub)
assert '@@' not in html
out.write_text(html,encoding='utf-8')
