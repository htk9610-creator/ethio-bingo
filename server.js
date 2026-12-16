const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());

// 1. የአድሚን ሚስጥራዊ ቁልፍ (Admin Password)
const ADMIN_PASS = "Admin1234";

// 2. የተጫዋቾች እና የጨዋታ መረጃ
const users = {};
let gameState = {
  status: 'WAITING', // WAITING, PLAYING, ENDED
  drawnNumbers: [],
  pot: 0,
  winner: null
};

const TICKET_PRICE = 10;
const HOUSE_FEE_PERCENT = 0.20; // 20% የቤት ኮሚሽን
let drawInterval = null;

// የቢንጎ ካርድ መፍጠሪያ (5x5)
function generateCard() {
  const ranges = [
    [1, 15],   // B
    [16, 30],  // I
    [31, 45],  // N
    [46, 60],  // G
    [61, 75]   // O
  ];
  const card = Array.from({ length: 5 }, () => Array(5).fill(0));
  for (let col = 0; col < 5; col++) {
    const [min, max] = ranges[col];
    const pool = [];
    for (let n = min; n <= max; n++) pool.push(n);
    for (let row = 0; row < 5; row++) {
      if (col === 2 && row === 2) {
        card[row][col] = 'FREE';
      } else {
        const idx = Math.floor(Math.random() * pool.length);
        card[row][col] = pool.splice(idx, 1)[0];
      }
    }
  }
  return card;
}

// አሸናፊነት ማረጋገጫ
function checkWin(card, drawn) {
  const isMarked = (val) => val === 'FREE' || drawn.includes(val);

  // ረድፎች (Rows) እና አምዶች (Columns)
  for (let i = 0; i < 5; i++) {
    if (card[i].every(isMarked)) return true;
    if ([0, 1, 2, 3, 4].every(r => isMarked(card[r][i]))) return true;
  }
  // ሰያፍ (Diagonals)
  if ([0, 1, 2, 3, 4].every(i => isMarked(card[i][i]))) return true;
  if ([0, 1, 2, 3, 4].every(i => isMarked(card[i][4 - i]))) return true;

  return false;
}

// ቁጥር ማውጣት መጀመሪያ
function startGameLoop() {
  if (drawInterval) clearInterval(drawInterval);
  gameState.status = 'PLAYING';
  gameState.drawnNumbers = [];
  gameState.winner = null;
  io.emit('gameState', gameState);

  drawInterval = setInterval(() => {
    if (gameState.status !== 'PLAYING') {
      clearInterval(drawInterval);
      return;
    }
    if (gameState.drawnNumbers.length >= 75) {
      gameState.status = 'ENDED';
      io.emit('gameState', gameState);
      clearInterval(drawInterval);
      setTimeout(resetGame, 5000);
      return;
    }
    let num;
    do {
      num = Math.floor(Math.random() * 75) + 1;
    } while (gameState.drawnNumbers.includes(num));

    gameState.drawnNumbers.push(num);
    io.emit('numberDrawn', { num, drawnNumbers: gameState.drawnNumbers });
  }, 3500);
}

function resetGame() {
  gameState = {
    status: 'WAITING',
    drawnNumbers: [],
    pot: 0,
    winner: null
  };
  Object.values(users).forEach(u => { u.card = null; });
  io.emit('gameReset', gameState);
}

// Socket.io ግንኙነት
io.on('connection', (socket) => {
  socket.on('register', ({ userId, name }) => {
    const id = String(userId || socket.id);
    if (!users[id]) {
      users[id] = { id, name: name || 'ተጫዋች', balance: 50, card: null }; // ለሙከራ 50 ብር ቦነስ
    }
    socket.userId = id;
    socket.emit('init', { user: users[id], gameState });
  });

  socket.on('buyCard', () => {
    const user = users[socket.userId];
    if (!user) return;
    if (gameState.status !== 'WAITING') {
      return socket.emit('errorMsg', 'ጨዋታው ተጀምሯል! ቀጣዩን ዙር ይጠብቁ።');
    }
    if (user.card) {
      return socket.emit('errorMsg', 'አስቀድመው ካርድ ገዝተዋል!');
    }
    if (user.balance < TICKET_PRICE) {
      return socket.emit('errorMsg', 'በቂ ሂሳብ የለዎትም! እባክዎ ገንዘብ ያስገቡ።');
    }

    user.balance -= TICKET_PRICE;
    user.card = generateCard();
    gameState.pot += Math.floor(TICKET_PRICE * (1 - HOUSE_FEE_PERCENT));

    socket.emit('cardBought', { card: user.card, balance: user.balance });
    io.emit('gameState', gameState);

    const activePlayers = Object.values(users).filter(u => u.card !== null).length;
    if (activePlayers >= 1 && gameState.status === 'WAITING') {
      setTimeout(() => {
        if (gameState.status === 'WAITING') startGameLoop();
      }, 5000);
    }
  });

  socket.on('claimBingo', () => {
    const user = users[socket.userId];
    if (!user || !user.card || gameState.status !== 'PLAYING') return;

    if (checkWin(user.card, gameState.drawnNumbers)) {
      gameState.status = 'ENDED';
      gameState.winner = user.name;
      user.balance += gameState.pot;
      clearInterval(drawInterval);

      io.emit('bingoWinner', {
        winner: user.name,
        prize: gameState.pot,
        winnerId: user.id,
        newBalance: user.balance
      });
      setTimeout(resetGame, 6000);
    } else {
      socket.emit('errorMsg', 'ገና ቢንጎ አልሞላም! ቁጥሮቹን በትክክል ያረጋግጡ።');
    }
  });

  // አድሚን ትዕዛዞች
  socket.on('adminGetUsers', ({ pass }) => {
    if (pass !== ADMIN_PASS) return socket.emit('errorMsg', 'የተሳሳተ የአድሚን ፓስወርድ!');
    socket.emit('adminUsersList', Object.values(users));
  });

  socket.on('adminUpdateBalance', ({ pass, targetId, amount }) => {
    if (pass !== ADMIN_PASS) return socket.emit('errorMsg', 'የተሳሳተ የአድሚን ፓስወርድ!');
    if (users[targetId]) {
      users[targetId].balance += Number(amount);
      if (users[targetId].balance < 0) users[targetId].balance = 0;
      io.emit('balanceUpdated', { userId: targetId, balance: users[targetId].balance });
      socket.emit('adminUsersList', Object.values(users));
    }
  });
});

// ዋናው የጨዋታ ገጽ (HTML/CSS/JS)
app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Holy Bingo 🎱</title>
  <script src="https://telegram.org/js/telegram-web-app.js"></script>
  <script src="/socket.io/socket.io.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: system-ui, sans-serif; }
    body { background: #0f172a; color: #f8fafc; padding: 14px; display: flex; justify-content: center; }
    .container { width: 100%; max-width: 420px; }
    .header { display: flex; justify-content: space-between; align-items: center; background: #1e293b; padding: 12px 16px; border-radius: 14px; margin-bottom: 12px; }
    .title { font-size: 20px; font-weight: 800; color: #fbbf24; }
    .balance-box { background: #064e3b; color: #34d399; padding: 6px 12px; border-radius: 10px; font-weight: 700; font-size: 14px; }
    .status-card { background: linear-gradient(135deg, #1e293b, #334155); padding: 16px; border-radius: 16px; text-align: center; margin-bottom: 14px; border: 1px solid #475569; }
    .pot { font-size: 22px; font-weight: 900; color: #fbbf24; margin-bottom: 6px; }
    .current-ball { width: 64px; height: 64px; border-radius: 50%; background: radial-gradient(circle at 30% 30%, #fde047, #ca8a04); color: #0f172a; font-size: 26px; font-weight: 900; display: flex; align-items: center; justify-content: center; margin: 10px auto; box-shadow: 0 0 20px rgba(250, 204, 21, 0.4); }
    .recent-balls { display: flex; gap: 6px; justify-content: center; margin-top: 8px; flex-wrap: wrap; }
    .mini-ball { background: #334155; color: #e2e8f0; width: 30px; height: 30px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; }
    .bingo-header { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 6px; }
    .bingo-header div { background: #fbbf24; color: #0f172a; text-align: center; font-weight: 900; padding: 8px 0; border-radius: 8px; font-size: 18px; }
    .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; background: #1e293b; padding: 10px; border-radius: 14px; margin-bottom: 14px; }
    .cell { aspect-ratio: 1; background: #0f172a; border: 2px solid #334155; border-radius: 10px; display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 800; cursor: pointer; transition: 0.15s; user-select: none; }
    .cell.marked { background: #10b981; color: #0f172a; border-color: #34d399; transform: scale(0.96); }
    .cell.free { background: #f59e0b; color: #0f172a; border-color: #fbbf24; font-size: 13px; }
    .btn { width: 100%; padding: 14px; border: none; border-radius: 12px; font-size: 16px; font-weight: 800; cursor: pointer; margin-bottom: 10px; }
    .btn-primary { background: #2563eb; color: white; }
    .btn-bingo { background: linear-gradient(90deg, #10b981, #059669); color: white; font-size: 20px; box-shadow: 0 4px 15px rgba(16, 185, 129, 0.4); }
    .btn-secondary { background: #334155; color: #e2e8f0; font-size: 14px; padding: 10px; }
    .toast { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); background: #ef4444; color: white; padding: 10px 18px; border-radius: 10px; font-weight: 700; display: none; z-index: 99; text-align: center; }
    .modal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.8); justify-content: center; align-items: center; padding: 16px; z-index: 50; }
    .modal-content { background: #1e293b; border-radius: 16px; padding: 18px; width: 100%; max-width: 380px; max-height: 85vh; overflow-y: auto; }
    input { width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: white; margin-bottom: 10px; }
    .user-row { display: flex; justify-content: space-between; align-items: center; background: #0f172a; padding: 10px; border-radius: 8px; margin-bottom: 8px; font-size: 13px; }
  </style>
</head>
<body>
  <div id="toast" class="toast"></div>
  <div class="container">
    <div class="header">
      <div class="title">🎱 HOLY BINGO</div>
      <div class="balance-box">ሂሳብ: <span id="balance">0</span> ብር</div>
    </div>

    <div class="status-card">
      <div class="pot">🏆 ደራሽ: <span id="pot">0</span> ብር</div>
      <div id="statusText" style="font-size:13px; color:#cbd5e1;">ጨዋታው እስኪጀመር ይጠብቁ...</div>
      <div class="current-ball" id="currentBall">--</div>
      <div class="recent-balls" id="recentBalls"></div>
    </div>

    <div class="bingo-header">
      <div>B</div><div>I</div><div>N</div><div>G</div><div>O</div>
    </div>
    <div class="grid" id="cardGrid">
      <div style="grid-column: span 5; text-align:center; padding:40px 10px; color:#94a3b8;">
        ለመጫወት ከታች "ካርድ ግዛ (10 ብር)" የሚለውን ይጫኑ!
      </div>
    </div>

    <button id="buyBtn" class="btn btn-primary" onclick="buyCard()">🎟️ ካርድ ግዛ (10 ብር)</button>
    <button id="bingoBtn" class="btn btn-bingo" style="display:none;" onclick="claimBingo()">🎉 BINGO! (አሸንፌያለሁ)</button>
    
    <div style="display:flex; gap:8px;">
      <button class="btn btn-secondary" onclick="openDeposit()">💰 ገንዘብ አስገባ / አውጣ</button>
      <button class="btn btn-secondary" onclick="openAdmin()">🔐 Admin</button>
    </div>
  </div>

  <div id="depositModal" class="modal">
    <div class="modal-content">
      <h3 style="margin-bottom:10px; color:#fbbf24;">💰 ገንዘብ ማስገቢያ / ማውጫ</h3>
      <p style="font-size:13px; color:#cbd5e1; margin-bottom:12px;">
        ገንዘብ ለማስገባት በቴሌብር ወይም በCBE ካስተላለፉ በኋላ የክፍያ ደረሰኙን ለአድሚኑ በቴሌግራም ይላኩ።
      </p>
      <p style="font-size:13px; background:#0f172a; padding:10px; border-radius:8px; margin-bottom:12px;">
        📱 <b>Telebirr:</b> 09XXXXXXXX<br/>
        🏦 <b>CBE:</b> 1000XXXXXXXXX<br/>
        🆔 <b>የእርስዎ መለያ (ID):</b> <span id="myIdText"></span>
      </p>
      <button class="btn btn-secondary" onclick="closeModals()">ዝጋ</button>
    </div>
  </div>

  <div id="adminModal" class="modal">
    <div class="modal-content">
      <h3 style="margin-bottom:10px; color:#34d399;">🔐 የአድሚን ፓነል</h3>
      <input type="password" id="adminPassInput" placeholder="የአድሚን ፓስወርድ ያስገቡ..." />
      <button class="btn btn-primary" onclick="loadAdminUsers()">ተጫዋቾችን አሳይ</button>
      <div id="adminUsersContainer"></div>
      <button class="btn btn-secondary" onclick="closeModals()">ዝጋ</button>
    </div>
  </div>

  <script>
    const socket = io();
    const tg = window.Telegram && window.Telegram.WebApp;
    if (tg) tg.expand();

    let myId = (tg && tg.initDataUnsafe && tg.initDataUnsafe.user) ? String(tg.initDataUnsafe.user.id) : localStorage.getItem('bingo_uid');
    if (!myId) {
      myId = 'USR-' + Math.floor(100000 + Math.random() * 900000);
      localStorage.setItem('bingo_uid', myId);
    }
    const myName = (tg && tg.initDataUnsafe && tg.initDataUnsafe.user) ? tg.initDataUnsafe.user.first_name : 'ተጫዋች_' + myId.slice(-4);
    document.getElementById('myIdText').innerText = myId;

    let myCard = null;
    let markedCells = new Set(['2-2']);

    function showToast(msg, color = '#ef4444') {
      const t = document.getElementById('toast');
      t.style.background = color;
      t.innerText = msg;
      t.style.display = 'block';
      setTimeout(() => t.style.display = 'none', 3500);
    }

    socket.emit('register', { userId: myId, name: myName });

    socket.on('init', ({ user, gameState }) => {
      document.getElementById('balance').innerText = user.balance;
      updateGameUI(gameState);
      if (user.card) {
        myCard = user.card;
        renderCard();
      }
    });

    socket.on('gameState', updateGameUI);

    socket.on('cardBought', ({ card, balance }) => {
      myCard = card;
      markedCells = new Set(['2-2']);
      document.getElementById('balance').innerText = balance;
      document.getElementById('buyBtn').style.display = 'none';
      document.getElementById('bingoBtn').style.display = 'block';
      renderCard();
      showToast('ካርድ በተሳካ ሁኔታ ተገዝቷል!', '#10b981');
    });

    socket.on('numberDrawn', ({ num, drawnNumbers }) => {
      document.getElementById('currentBall').innerText = getLetter(num) + '-' + num;
      const recent = drawnNumbers.slice(-6).reverse();
      document.getElementById('recentBalls').innerHTML = recent.map(n => '<div class="mini-ball">' + n + '</div>').join('');
    });

    socket.on('bingoWinner', ({ winner, prize, winnerId, newBalance }) => {
      showToast('🎉 ' + winner + ' ' + prize + ' ብር አሸንፏል!', '#10b981');
      if (winnerId === myId) document.getElementById('balance').innerText = newBalance;
    });

    socket.on('gameReset', (state) => {
      myCard = null;
      markedCells = new Set(['2-2']);
      document.getElementById('buyBtn').style.display = 'block';
      document.getElementById('bingoBtn').style.display = 'none';
      document.getElementById('currentBall').innerText = '--';
      document.getElementById('recentBalls').innerHTML = '';
      document.getElementById('cardGrid').innerHTML = '<div style="grid-column: span 5; text-align:center; padding:40px 10px; color:#94a3b8;">አዲስ ዙር! "ካርድ ግዛ" የሚለውን ይጫኑ።</div>';
      updateGameUI(state);
    });

    socket.on('balanceUpdated', ({ userId, balance }) => {
      if (userId === myId) {
        document.getElementById('balance').innerText = balance;
        showToast('ሂሳብዎ ተሻሽሏል: ' + balance + ' ብር', '#10b981');
      }
    });

    socket.on('errorMsg', (msg) => showToast(msg));

    function getLetter(n) {
      if (n <= 15) return 'B';
      if (n <= 30) return 'I';
      if (n <= 45) return 'N';
      if (n <= 60) return 'G';
      return 'O';
    }

    function updateGameUI(state) {
      document.getElementById('pot').innerText = state.pot;
      const st = document.getElementById('statusText');
      if (state.status === 'WAITING') st.innerText = '⏳ ካርድ ይግዙ — ጨዋታው በጥቂት ሰከንዶች ይጀምራል';
      else if (state.status === 'PLAYING') st.innerText = '🔥 ጨዋታው እየተካሄደ ነው...';
      else st.innerText = '🏁 ጨዋታው ተጠናቋል! አዲስ ዙር እየተዘጋጀ ነው...';
    }

    function renderCard() {
      const grid = document.getElementById('cardGrid');
      grid.innerHTML = '';
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 5; c++) {
          const val = myCard[r][c];
          const key = r + '-' + c;
          const div = document.createElement('div');
          div.className = 'cell' + (val === 'FREE' ? ' free' : '') + (markedCells.has(key) ? ' marked' : '');
          div.innerText = val;
          div.onclick = () => {
            if (val === 'FREE') return;
            if (markedCells.has(key)) markedCells.delete(key);
            else markedCells.add(key);
            renderCard();
          };
          grid.appendChild(div);
        }
      }
    }

    function buyCard() { socket.emit('buyCard'); }
    function claimBingo() { socket.emit('claimBingo'); }
    function openDeposit() { document.getElementById('depositModal').style.display = 'flex'; }
    function openAdmin() { document.getElementById('adminModal').style.display = 'flex'; }
    function closeModals() {
      document.getElementById('depositModal').style.display = 'none';
      document.getElementById('adminModal').style.display = 'none';
    }

    function loadAdminUsers() {
      const pass = document.getElementById('adminPassInput').value;
      socket.emit('adminGetUsers', { pass });
    }

    socket.on('adminUsersList', (list) => {
      const pass = document.getElementById('adminPassInput').value;
      const container = document.getElementById('adminUsersContainer');
      container.innerHTML = list.map(u => 
        '<div class="user-row">' +
          '<div><b>' + u.name + '</b><br/><span style="color:#94a3b8">' + u.id + ' | ' + u.balance + ' ብር</span></div>' +
          '<div>' +
            '<button style="background:#10b981; border:none; padding:5px 8px; border-radius:6px; color:white; font-weight:bold; margin-right:4px;" onclick="updateBal(\'' + u.id + '\', 50, \'' + pass + '\')">+50</button>' +
            '<button style="background:#ef4444; border:none; padding:5px 8px; border-radius:6px; color:white; font-weight:bold;" onclick="updateBal(\'' + u.id + '\', -50, \'' + pass + '\')">-50</button>' +
          '</div>' +
        '</div>'
      ).join('');
    });

    function updateBal(targetId, amount, pass) {
      socket.emit('adminUpdateBalance', { pass, targetId, amount });
    }
  </script>
</body>
</html>`);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Holy Bingo running on port ' + PORT));
