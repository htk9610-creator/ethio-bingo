const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const ADMIN_PASS = "Admin1234";
const CARD_PRICE = 10;

let players = {};
let gameState = {
  status: 'waiting', // waiting, playing, ended
  calledNumbers: [],
  currentNumber: null,
  pot: 0,
  winner: null
};

let drawInterval = null;

function generateBingoCard() {
  const ranges = [
    [1, 15],   // B
    [16, 30],  // I
    [31, 45],  // N
    [46, 60],  // G
    [61, 75]   // O
  ];
  const card = [];
  for (let col = 0; col < 5; col++) {
    const [min, max] = ranges[col];
    const nums = [];
    while (nums.length < 5) {
      const r = Math.floor(Math.random() * (max - min + 1)) + min;
      if (!nums.includes(r)) nums.push(r);
    }
    card.push(nums);
  }
  const grid = [];
  for (let row = 0; row < 5; row++) {
    const rowArr = [];
    for (let col = 0; col < 5; col++) {
      if (row === 2 && col === 2) {
        rowArr.push({ num: 'FREE', marked: true });
      } else {
        rowArr.push({ num: card[col][row], marked: false });
      }
    }
    grid.push(rowArr);
  }
  return grid;
}

function checkWin(card) {
  for (let r = 0; r < 5; r++) {
    if (card[r].every(c => c.marked)) return true;
  }
  for (let c = 0; c < 5; c++) {
    if ([0, 1, 2, 3, 4].every(r => card[r][c].marked)) return true;
  }
  if ([0, 1, 2, 3, 4].every(i => card[i][i].marked)) return true;
  if ([0, 1, 2, 3, 4].every(i => card[i][4 - i].marked)) return true;
  return false;
}

function getLetter(num) {
  if (num <= 15) return 'B-' + num;
  if (num <= 30) return 'I-' + num;
  if (num <= 45) return 'N-' + num;
  if (num <= 60) return 'G-' + num;
  return 'O-' + num;
}

function startDrawing() {
  if (drawInterval) clearInterval(drawInterval);
  gameState.status = 'playing';
  gameState.calledNumbers = [];
  gameState.currentNumber = null;
  gameState.winner = null;
  io.emit('gameState', gameState);

  drawInterval = setInterval(() => {
    if (gameState.status !== 'playing') {
      clearInterval(drawInterval);
      return;
    }
    if (gameState.calledNumbers.length >= 75) {
      gameState.status = 'ended';
      clearInterval(drawInterval);
      io.emit('gameState', gameState);
      return;
    }
    let nextNum;
    do {
      nextNum = Math.floor(Math.random() * 75) + 1;
    } while (gameState.calledNumbers.includes(nextNum));

    gameState.calledNumbers.push(nextNum);
    gameState.currentNumber = getLetter(nextNum);
    io.emit('numberCalled', {
      num: nextNum,
      label: gameState.currentNumber,
      calledNumbers: gameState.calledNumbers
    });
  }, 3500);
}

app.get('/manifest.json', (req, res) => {
  res.json({
    name: "Holy Bingo",
    short_name: "Holy Bingo",
    start_url: "/",
    display: "standalone",
    background_color: "#0f172a",
    theme_color: "#0f172a",
    icons: [
      {
        src: "https://cdn-icons-png.flaticon.com/512/805/805404.png",
        sizes: "512x512",
        type: "image/png"
      }
    ]
  });
});

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <meta name="theme-color" content="#0f172a" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <link rel="manifest" href="/manifest.json" />
  <title>Holy Bingo</title>
  <script src="/socket.io/socket.io.js"></script>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: #0f172a; color: #f8fafc; padding: 12px; display: flex; flex-direction: column; align-items: center; }
    .container { width: 100%; max-width: 440px; }
    .header { background: #1e293b; padding: 14px; border-radius: 14px; display: flex; justify-content: space-between; align-items: center; border: 1px solid #334155; margin-bottom: 12px; }
    .brand { font-size: 20px; font-weight: 800; color: #facc15; display: flex; align-items: center; gap: 8px; }
    .pid { font-size: 12px; color: #94a3b8; margin-top: 2px; }
    .balance { background: #065f46; color: #6ee7b7; padding: 8px 14px; border-radius: 10px; font-weight: 700; font-size: 15px; border: 1px solid #10b981; }
    .board { background: #1e293b; padding: 16px; border-radius: 16px; text-align: center; border: 1px solid #334155; margin-bottom: 12px; }
    .pot { font-size: 22px; font-weight: 800; color: #fbbf24; margin-bottom: 6px; }
    .status { font-size: 14px; color: #cbd5e1; margin-bottom: 12px; }
    .ball { width: 84px; height: 84px; border-radius: 50%; background: radial-gradient(circle at 30% 30%, #fde047, #ca8a04); color: #0f172a; font-size: 24px; font-weight: 900; display: flex; align-items: center; justify-content: center; margin: 0 auto 10px; box-shadow: 0 0 20px rgba(250, 204, 21, 0.4); }
    .bingo-letters { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 8px; }
    .letter { background: #facc15; color: #0f172a; font-weight: 900; padding: 8px 0; border-radius: 8px; text-align: center; font-size: 18px; }
    .card-box { background: #1e293b; padding: 12px; border-radius: 14px; border: 1px solid #334155; margin-bottom: 12px; min-height: 180px; display: flex; align-items: center; justify-content: center; }
    .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; width: 100%; }
    .cell { background: #334155; border: none; color: #fff; font-size: 17px; font-weight: 700; padding: 14px 0; border-radius: 8px; cursor: pointer; }
    .cell.marked { background: #16a34a; color: #fff; box-shadow: inset 0 0 8px rgba(0,0,0,0.4); }
    .cell.free { background: #eab308; color: #0f172a; font-size: 13px; }
    .btn { width: 100%; padding: 14px; border: none; border-radius: 12px; font-size: 16px; font-weight: 700; cursor: pointer; margin-bottom: 10px; }
    .btn-primary { background: #2563eb; color: #fff; }
    .btn-bingo { background: #dc2626; color: #fff; font-size: 20px; animation: pulse 1.2s infinite; }
    .row-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .btn-sec { background: #334155; color: #f8fafc; padding: 12px; border: none; border-radius: 12px; font-weight: 700; font-size: 14px; cursor: pointer; }
    .modal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.8); align-items: center; justify-content: center; padding: 16px; z-index: 999; }
    .modal.active { display: flex; }
    .modal-box { background: #1e293b; border: 1px solid #475569; border-radius: 16px; padding: 18px; width: 100%; max-width: 400px; max-height: 85vh; overflow-y: auto; }
    input { width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #475569; background: #0f172a; color: #fff; margin-bottom: 10px; font-size: 15px; }
    .player-item { background: #0f172a; padding: 10px; border-radius: 10px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
    @keyframes pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.03); } }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div>
        <div class="brand">🎱 HOLY BINGO</div>
        <div class="pid" id="playerIdText">ID: በመገናኘት ላይ...</div>
      </div>
      <div class="balance" id="balanceText">ሂሳብ: 0 ብር</div>
    </div>

    <div class="board">
      <div class="pot" id="potText">🏆 ደራሽ: 0 ብር</div>
      <div class="status" id="statusText">ጨዋታው እስኪጀመር ይጠብቁ...</div>
      <div class="ball" id="currentBall">--</div>
      <div id="recentBalls" style="font-size:12px; color:#94a3b8;"></div>
    </div>

    <div class="bingo-letters">
      <div class="letter">B</div><div class="letter">I</div><div class="letter">N</div><div class="letter">G</div><div class="letter">O</div>
    </div>

    <div class="card-box" id="cardContainer">
      <div style="color:#94a3b8; text-align:center;">ለመጫወት ከታች "ካርድ ግዛ (10 ብር)" የሚለውን ይጫኑ!</div>
    </div>

    <button class="btn btn-bingo" id="bingoBtn" style="display:none;" onclick="claimBingo()">🎉 BINGO! (አሸንፌያለሁ)</button>
    <button class="btn btn-primary" onclick="buyCard()">🎟️ ካርድ ግዛ (10 ብር)</button>

    <div class="row-btns">
      <button class="btn-sec" onclick="openModal('walletModal')">💰 ገንዘብ አስገባ / አውጣ</button>
      <button class="btn-sec" onclick="openModal('adminModal')">🔐 Admin</button>
    </div>
  </div>

  <!-- Wallet Modal -->
  <div class="modal" id="walletModal">
    <div class="modal-box">
      <h3 style="margin-top:0; color:#facc15;">💰 ገንዘብ አስገባ / አውጣ</h3>
      <p style="font-size:14px; color:#cbd5e1;">የእርስዎ መለያ ID: <strong id="walletPid" style="color:#38bdf8;">---</strong></p>
      <p style="font-size:13px; color:#94a3b8;">ሂሳብ ለመሙላት ወይም ለማውጣት የእርስዎን ID ለAdmin ይላኩ። (Telebirr / CBE)</p>
      <button class="btn btn-primary" onclick="closeModal('walletModal')">ዝጋ</button>
    </div>
  </div>

  <!-- Admin Modal -->
  <div class="modal" id="adminModal">
    <div class="modal-box">
      <h3 style="margin-top:0; color:#facc15;">🔐 Admin መቆጣጠሪያ</h3>
      <div id="adminLoginSection">
        <input type="password" id="adminPassInput" placeholder="የAdmin ሚስጥር ቁጥር ያስገቡ" />
        <button class="btn btn-primary" onclick="adminLogin()">ግባ</button>
      </div>
      <div id="adminPanel" style="display:none;">
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:12px;">
          <button class="btn btn-primary" style="margin:0; background:#16a34a;" onclick="adminAction('start')">▶️ ጨዋታ ጀምር</button>
          <button class="btn btn-primary" style="margin:0; background:#dc2626;" onclick="adminAction('reset')">🔄 አዲስ ዙር</button>
        </div>
        <h4 style="margin:8px 0;">ተጫዋቾች እና ሂሳብ መሙያ</h4>
        <div id="playersList"></div>
      </div>
      <button class="btn-sec" style="width:100%; margin-top:8px;" onclick="closeModal('adminModal')">ዝጋ</button>
    </div>
  </div>

  <script>
    var socket = io();
    var myId = localStorage.getItem('holy_bingo_id');
    if (!myId) {
      myId = 'HB-' + Math.floor(1000 + Math.random() * 9000);
      localStorage.setItem('holy_bingo_id', myId);
    }
    document.getElementById('playerIdText').innerText = 'ID: ' + myId;
    document.getElementById('walletPid').innerText = myId;

    var myCard = null;
    var calledList = [];
    var adminPassword = '';

    socket.on('connect', function() {
      socket.emit('registerPlayer', myId);
    });

    socket.on('playerData', function(data) {
      document.getElementById('balanceText').innerText = 'ሂሳብ: ' + data.balance + ' ብር';
      if (data.card) {
        myCard = data.card;
        renderCard();
      } else {
        myCard = null;
        document.getElementById('cardContainer').innerHTML = '<div style="color:#94a3b8; text-align:center;">ለመጫወት ከታች "ካርድ ግዛ (10 ብር)" የሚለውን ይጫኑ!</div>';
        document.getElementById('bingoBtn').style.display = 'none';
      }
    });

    socket.on('gameState', function(state) {
      document.getElementById('potText').innerText = '🏆 ደራሽ: ' + state.pot + ' ብር';
      calledList = state.calledNumbers || [];
      if (state.status === 'waiting') {
        document.getElementById('statusText').innerText = 'ጨዋታው እስኪጀመር ይጠብቁ...';
        document.getElementById('currentBall').innerText = '--';
        document.getElementById('recentBalls').innerText = '';
      } else if (state.status === 'playing') {
        document.getElementById('statusText').innerText = 'ጨዋታው ተጀምሯል! ቁጥሮች እየወጡ ነው...';
        if (state.currentNumber) document.getElementById('currentBall').innerText = state.currentNumber;
      } else if (state.status === 'ended') {
        document.getElementById('statusText').innerText = state.winner ? ('🎉 አሸናፊ: ' + state.winner) : 'ጨዋታው አልቋል!';
      }
    });

    socket.on('numberCalled', function(data) {
      calledList = data.calledNumbers;
      document.getElementById('currentBall').innerText = data.label;
      var last5 = calledList.slice(-5).join(', ');
      document.getElementById('recentBalls').innerText = 'የወጡ ቁጥሮች (' + calledList.length + '/75): ' + last5;
    });

    socket.on('msg', function(text) {
      alert(text);
    });

    socket.on('adminPlayers', function(list) {
      var container = document.getElementById('playersList');
      container.innerHTML = '';
      Object.keys(list).forEach(function(id) {
        var p = list[id];
        var div = document.createElement('div');
        div.className = 'player-item';
        div.innerHTML = '<div><strong>' + id + '</strong><br/>ሂሳብ: ' + p.balance + ' ብር ' + (p.card ? '🎟️' : '') + '</div>' +
          '<div><button onclick="addBalance(\\'' + id + '\\', 50)" style="background:#16a34a;color:#fff;border:none;padding:6px 8px;border-radius:6px;margin-right:4px;">+50</button>' +
          '<button onclick="addBalance(\\'' + id + '\\', 100)" style="background:#2563eb;color:#fff;border:none;padding:6px 8px;border-radius:6px;">+100</button></div>';
        container.appendChild(div);
      });
    });

    function renderCard() {
      if (!myCard) return;
      var grid = document.createElement('div');
      grid.className = 'grid';
      for (var r = 0; r < 5; r++) {
        for (var c = 0; c < 5; c++) {
          (function(row, col) {
            var cellData = myCard[row][col];
            var btn = document.createElement('button');
            btn.className = 'cell' + (cellData.marked ? ' marked' : '') + (cellData.num === 'FREE' ? ' free' : '');
            btn.innerText = cellData.num;
            btn.onclick = function() {
              if (cellData.num === 'FREE') return;
              socket.emit('markCell', { id: myId, row: row, col: col });
            };
            grid.appendChild(btn);
          })(r, c);
        }
      }
      var box = document.getElementById('cardContainer');
      box.innerHTML = '';
      box.appendChild(grid);
      document.getElementById('bingoBtn').style.display = 'block';
    }

    function buyCard() {
      socket.emit('buyCard', myId);
    }

    function claimBingo() {
      socket.emit('claimBingo', myId);
    }

    function openModal(id) {
      document.getElementById(id).className = 'modal active';
    }

    function closeModal(id) {
      document.getElementById(id).className = 'modal';
    }

    function adminLogin() {
      var pass = document.getElementById('adminPassInput').value;
      socket.emit('adminAuth', pass, function(ok) {
        if (ok) {
          adminPassword = pass;
          document.getElementById('adminLoginSection').style.display = 'none';
          document.getElementById('adminPanel').style.display = 'block';
        } else {
          alert('የተሳሳተ የሚስጥር ቁጥር!');
        }
      });
    }

    function adminAction(type) {
      socket.emit('adminAction', { pass: adminPassword, type: type });
    }

    function addBalance(targetId, amount) {
      socket.emit('adminAddBalance', { pass: adminPassword, targetId: targetId, amount: amount });
    }
  </script>
</body>
</html>`);
});

io.on('connection', (socket) => {
  socket.on('registerPlayer', (id) => {
    if (!players[id]) {
      players[id] = { balance: 0, card: null };
    }
    socket.playerId = id;
    socket.emit('playerData', players[id]);
    socket.emit('gameState', gameState);
  });

  socket.on('buyCard', (id) => {
    if (!players[id]) return;
    if (gameState.status === 'playing') {
      socket.emit('msg', 'ጨዋታው ተጀምሯል! ቀጣዩ ዙር እስኪጀመር ይጠብቁ።');
      return;
    }
    if (players[id].card) {
      socket.emit('msg', 'ቀድሞውኑ ካርድ ገዝተዋል!');
      return;
    }
    if (players[id].balance < CARD_PRICE) {
      socket.emit('msg', 'በቂ ሂሳብ የለዎትም! እባክዎ ሂሳብ ይሙሉ።');
      return;
    }
    players[id].balance -= CARD_PRICE;
    players[id].card = generateBingoCard();
    gameState.pot += CARD_PRICE;
    socket.emit('playerData', players[id]);
    io.emit('gameState', gameState);
  });

  socket.on('markCell', ({ id, row, col }) => {
    const p = players[id];
    if (!p || !p.card) return;
    const cell = p.card[row][col];
    if (cell.num === 'FREE') return;
    if (!gameState.calledNumbers.includes(cell.num)) {
      socket.emit('msg', 'ይህ ቁጥር (' + cell.num + ') ገና አልወጣም!');
      return;
    }
    cell.marked = !cell.marked;
    socket.emit('playerData', p);
  });

  socket.on('claimBingo', (id) => {
    const p = players[id];
    if (!p || !p.card || gameState.status !== 'playing') return;
    if (checkWin(p.card)) {
      gameState.status = 'ended';
      gameState.winner = id + ' (' + gameState.pot + ' ብር አሸንፏል!)';
      p.balance += gameState.pot;
      gameState.pot = 0;
      if (drawInterval) clearInterval(drawInterval);
      socket.emit('playerData', p);
      io.emit('gameState', gameState);
      io.emit('msg', '🎉 እንኳን ደስ አለዎት! ' + id + ' ቢንጎ አሸንፏል!');
    } else {
      socket.emit('msg', 'ገና ቢንጎ አልሞላም! 5 ቁጥሮችን በአግድም፣ በቁመት ወይም በሰያፍ ይሙሉ።');
    }
  });

  socket.on('adminAuth', (pass, cb) => {
    if (pass === ADMIN_PASS) {
      cb(true);
      socket.emit('adminPlayers', players);
    } else {
      cb(false);
    }
  });

  socket.on('adminAction', ({ pass, type }) => {
    if (pass !== ADMIN_PASS) return;
    if (type === 'start') {
      startDrawing();
    } else if (type === 'reset') {
      if (drawInterval) clearInterval(drawInterval);
      gameState = { status: 'waiting', calledNumbers: [], currentNumber: null, pot: 0, winner: null };
      Object.keys(players).forEach(k => { players[k].card = null; });
      io.emit('gameState', gameState);
      io.emit('msg', 'አዲስ ዙር ተጀምሯል! ካርድ መግዛት ይችላሉ።');
    }
  });

  socket.on('adminAddBalance', ({ pass, targetId, amount }) => {
    if (pass !== ADMIN_PASS || !players[targetId]) return;
    players[targetId].balance += amount;
    socket.emit('adminPlayers', players);
    io.emit('msg', 'ለተጫዋች ' + targetId + ' ' + amount + ' ብር ተሞልቷል!');
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Holy Bingo running on port ' + PORT));
