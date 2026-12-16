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
  status: 'WAITING',
  drawnNumbers: [],
  currentNumber: null,
  pot: 0,
  entryFee: 10,
  players: {},
  winner: null,
  countdown: 20
};

// 5x5 የቢንጎ ካርድ መፍጠሪያ (B-I-N-G-O)
function generateBingoCard() {
  const ranges = [[1, 15], [16, 30], [31, 45], [46, 60], [61, 75]];
  const card = [[], [], [], [], []];
  for (let col = 0; col < 5; col++) {
    const [min, max] = ranges[col];
    const nums = [];
    while (nums.length < 5) {
      const n = Math.floor(Math.random() * (max - min + 1)) + min;
      if (!nums.includes(n)) nums.push(n);
    }
    for (let row = 0; row < 5; row++) card[row][col] = nums[row];
  }
  card[2][2] = 'FREE';
  return card;
}

// አሸናፊ መሆኑን ማረጋገጫ
function checkBingoWin(card, marked, drawn) {
  const isMarked = (r, c) => {
    const val = card[r][c];
    if (val === 'FREE') return true;
    return marked.includes(val) && drawn.includes(val);
  };
  for (let i = 0; i < 5; i++) {
    if ([0, 1, 2, 3, 4].every(c => isMarked(i, c))) return true;
    if ([0, 1, 2, 3, 4].every(r => isMarked(r, i))) return true;
  }
  if ([0, 1, 2, 3, 4].every(i => isMarked(i, i))) return true;
  if ([0, 1, 2, 3, 4].every(i => isMarked(i, 4 - i))) return true;
  return false;
}

let gameLoop = null;
function startGameCycle() {
  if (gameLoop) clearInterval(gameLoop);
  gameState.status = 'WAITING';
  gameState.drawnNumbers = [];
  gameState.currentNumber = null;
  gameState.players = {};
  gameState.pot = 0;
  gameState.winner = null;
  gameState.countdown = 20;

  gameLoop = setInterval(() => {
    if (gameState.status === 'WAITING') {
      gameState.countdown--;
      io.emit('stateUpdate', getPublicState());
      if (gameState.countdown <= 0) {
        if (Object.keys(gameState.players).length > 0) {
          gameState.status = 'PLAYING';
        } else {
          gameState.countdown = 20;
        }
      }
    } else if (gameState.status === 'PLAYING') {
      if (gameState.drawnNumbers.length >= 75) {
        gameState.status = 'ENDED';
        setTimeout(startGameCycle, 6000);
        return;
      }
      let nextNum;
      do {
        nextNum = Math.floor(Math.random() * 75) + 1;
      } while (gameState.drawnNumbers.includes(nextNum));

      gameState.drawnNumbers.push(nextNum);
      gameState.currentNumber = nextNum;
      io.emit('stateUpdate', getPublicState());
    }
  }, 3000);
}

function getPublicState() {
  return {
    status: gameState.status,
    drawnNumbers: gameState.drawnNumbers,
    currentNumber: gameState.currentNumber,
    pot: gameState.pot,
    entryFee: gameState.entryFee,
    playerCount: Object.keys(gameState.players).length,
    winner: gameState.winner,
    countdown: gameState.countdown
  };
}

startGameCycle();

io.on('connection', (socket) => {
  socket.on('registerUser', (userData) => {
    const id = String(userData.id || 'guest_' + socket.id.slice(0, 5));
    if (!users[id]) {
      users[id] = { id, name: userData.name || 'ተጫዋች', balance: 20 };
    }
    socket.userId = id;
    socket.emit('userData', users[id]);
    socket.emit('stateUpdate', getPublicState());
  });

  socket.on('buyCard', () => {
    const user = users[socket.userId];
    if (!user) return;
    if (gameState.status !== 'WAITING') return socket.emit('toast', 'ጨዋታው ተጀምሯል! የሚቀጥለውን ዙር ይጠብቁ።');
    if (gameState.players[socket.id]) return socket.emit('toast', 'ቀድመው ካርድ ገዝተዋል!');
    if (user.balance < gameState.entryFee) return socket.emit('toast', 'በቂ ባላንስ የለዎትም! እባክዎ ገንዘብ ያስገቡ።');

    user.balance -= gameState.entryFee;
    gameState.pot += Math.floor(gameState.entryFee * 0.8);
    const card = generateBingoCard();
    gameState.players[socket.id] = { userId: user.id, name: user.name, card, marked: ['FREE'] };

    socket.emit('userData', user);
    socket.emit('cardAssigned', card);
    io.emit('stateUpdate', getPublicState());
    socket.emit('toast', 'ካርድ በተሳካ ሁኔታ ገዝተዋል! መልካም እድል!');
  });

  socket.on('markNumber', (num) => {
    const p = gameState.players[socket.id];
    if (!p) return;
    if (gameState.drawnNumbers.includes(num) && !p.marked.includes(num)) {
      p.marked.push(num);
      socket.emit('markedUpdate', p.marked);
    }
  });

  socket.on('claimBingo', () => {
    const p = gameState.players[socket.id];
    const user = users[socket.userId];
    if (!p || !user || gameState.status !== 'PLAYING') return;

    if (checkBingoWin(p.card, p.marked, gameState.drawnNumbers)) {
      const winAmount = gameState.pot;
      user.balance += winAmount;
      gameState.status = 'ENDED';
      gameState.winner = { name: user.name, amount: winAmount };
      socket.emit('userData', user);
      io.emit('stateUpdate', getPublicState());
      setTimeout(startGameCycle, 7000);
    } else {
      socket.emit('toast', '❌ ገና ቢንጎ አልሞላም! የተጠሩ ቁጥሮችን በትክክል ይምረጡ።');
    }
  });

  socket.on('adminAction', (data) => {
    if (data.password !== ADMIN_PASS) return socket.emit('toast', 'የተሳሳተ የአድሚን ፓስወርድ!');
    if (data.type === 'GET_USERS') {
      socket.emit('adminUsersList', Object.values(users));
    } else if (data.type === 'UPDATE_BALANCE') {
      const target = users[data.targetId];
      if (target) {
        target.balance += Number(data.amount);
        if (target.balance < 0) target.balance = 0;
        socket.emit('adminUsersList', Object.values(users));
        socket.emit('toast', target.name + ' ባላንስ ተስተካክሏል!');
        io.emit('refreshUserIfMatch', target);
      }
    }
  });
});

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>Holy Bingo 🎱</title>
  <script src="https://telegram.org/js/telegram-web-app.js"></script>
  <script src="/socket.io/socket.io.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; }
    body { background: #0f172a; color: #f8fafc; padding: 12px; display: flex; flex-direction: column; align-items: center; min-height: 100vh; }
    .container { width: 100%; max-width: 420px; }
    .header { display: flex; justify-content: space-between; align-items: center; background: #1e293b; padding: 12px 16px; border-radius: 16px; margin-bottom: 12px; border: 1px solid #334155; }
    .title { font-size: 20px; font-weight: 800; color: #fbbf24; }
    .balance-box { background: #064e3b; color: #34d399; padding: 6px 12px; border-radius: 12px; font-weight: 700; font-size: 15px; border: 1px solid #059669; }
    .status-card { background: linear-gradient(135deg, #1e293b, #0f172a); border: 1px solid #334155; border-radius: 16px; padding: 14px; text-align: center; margin-bottom: 12px; }
    .pot { font-size: 22px; font-weight: 900; color: #fbbf24; margin-bottom: 4px; }
    .current-ball { width: 64px; height: 64px; border-radius: 50%; background: radial-gradient(circle at 30% 30%, #fde047, #d97706); color: #0f172a; font-size: 26px; font-weight: 900; display: flex; align-items: center; justify-content: center; margin: 8px auto; box-shadow: 0 0 20px rgba(251, 191, 36, 0.5); }
    .recent-balls { display: flex; gap: 6px; justify-content: center; flex-wrap: wrap; margin-top: 8px; }
    .mini-ball { background: #334155; color: #e2e8f0; width: 28px; height: 28px; border-radius: 50%; font-size: 12px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
    .bingo-header { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 6px; text-align: center; font-weight: 900; font-size: 18px; }
    .bingo-header div { background: #fbbf24; color: #0f172a; padding: 6px; border-radius: 10px; }
    .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; background: #1e293b; padding: 10px; border-radius: 16px; border: 1px solid #334155; }
    .cell { aspect-ratio: 1; background: #0f172a; border: 1px solid #334155; border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 800; cursor: pointer; user-select: none; transition: 0.15s; }
    .cell.marked { background: #10b981; color: #0f172a; border-color: #34d399; transform: scale(0.95); }
    .cell.free { background: #f59e0b; color: #0f172a; font-size: 12px; }
    .btn { width: 100%; padding: 14px; border: none; border-radius: 14px; font-size: 16px; font-weight: 800; cursor: pointer; margin-top: 10px; transition: 0.2s; }
    .btn-primary { background: #2563eb; color: white; }
    .btn-bingo { background: linear-gradient(90deg, #f59e0b, #ef4444); color: white; font-size: 20px; letter-spacing: 1px; box-shadow: 0 4px 15px rgba(239, 68, 68, 0.4); }
    .btn-secondary { background: #334155; color: #e2e8f0; font-size: 14px; padding: 10px; }
    .toast { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); background: #1e293b; color: #fbbf24; border: 1px solid #fbbf24; padding: 10px 18px; border-radius: 12px; font-weight: 700; z-index: 999; display: none; text-align: center; width: 90%; max-width: 380px; }
    .modal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.85); z-index: 1000; padding: 16px; align-items: center; justify-content: center; }
    .modal-content { background: #1e293b; border-radius: 16px; padding: 18px; width: 100%; max-width: 380px; border: 1px solid #475569; max-height: 85vh; overflow-y: auto; }
    input { width: 100%; padding: 10px; border-radius: 10px; border: 1px solid #475569; background: #0f172a; color: white; margin-top: 8px; }
    .user-row { display: flex; justify-content: space-between; align-items: center; background: #0f172a; padding: 10px; border-radius: 10px; margin-top: 8px; font-size: 13px; }
  </style>
</head>
<body>
  <div id="toast" class="toast"></div>
  <div class="container">
    <div class="header">
      <div>
        <div class="title">🎱 HOLY BINGO</div>
        <div id="userName" style="font-size: 12px; color: #94a3b8;">ID: ...</div>
      </div>
      <div class="balance-box" id="userBalance">0 ብር</div>
    </div>

    <div class="status-card">
      <div class="pot">🏆 ደራሽ: <span id="potAmount">0</span> ብር</div>
      <div id="gameStatusText" style="font-size: 13px; color: #94a3b8;">ጨዋታው እስኪጀመር ይጠብቁ...</div>
      <div class="current-ball" id="currentBall">--</div>
      <div class="recent-balls" id="recentBalls"></div>
    </div>

    <div class="bingo-header">
      <div>B</div><div>I</div><div>N</div><div>G</div><div>O</div>
    </div>
    <div class="grid" id="bingoGrid">
      <div style="grid-column: span 5; text-align: center; padding: 40px 10px; color: #94a3b8;">
        ለመጫወት ከታች <b>"ካርድ ግዛ (10 ብር)"</b> የሚለውን ይጫኑ!
      </div>
    </div>

    <button id="buyBtn" class="btn btn-primary" onclick="buyCard()">🎟️ ካርድ ግዛ (10 ብር)</button>
    <button id="bingoBtn" class="btn btn-bingo" style="display:none;" onclick="claimBingo()">🎉 BINGO! (አሸንፌያለሁ)</button>

    <div style="display: flex; gap: 8px; margin-top: 6px;">
      <button class="btn btn-secondary" onclick="openWallet()">💰 ገንዘብ አስገባ / አውጣ</button>
      <button class="btn btn-secondary" onclick="openAdmin()">🔐 Admin</button>
    </div>
  </div>

  <div id="walletModal" class="modal">
    <div class="modal-content">
      <h3 style="color:#fbbf24; margin-bottom:10px;">💰 ገንዘብ ማስገቢያ እና ማውጫ</h3>
      <p style="font-size:13px; line-height:1.5; color:#cbd5e1;">
        1. ወደ <b>Telebirr: 09XXXXXXXX</b> ወይም <b>CBE: 1000XXXXXXXX</b> የሚፈልጉትን ብር ይላኩ።<br><br>
        2. የከፈሉበትን ደረሰኝ (Screenshot) እና የእርስዎን መለያ ቁጥር (<b id="modalUserId" style="color:#34d399;"></b>) በቴሌግራም ለአድሚን ይላኩ።<br><br>
        3. ወዲያውኑ ባላንስዎ ላይ ይጨመርልዎታል! ሲያሸንፉም በዚሁ መንገድ በቴሌብር ወዲያውኑ ይላክልዎታል።
      </p>
      <button class="btn btn-primary" onclick="closeModals()">ዝጋ (Close)</button>
    </div>
  </div>

  <div id="adminModal" class="modal">
    <div class="modal-content">
      <h3 style="color:#fbbf24;">🔐 የአድሚን መቆጣጠሪያ</h3>
      <input type="password" id="adminPassInput" placeholder="የአድሚን ፓስወርድ ያስገቡ (Admin1234)" />
      <button class="btn btn-primary" onclick="loadAdminUsers()">ተጫዋቾችን አሳይ</button>
      <div id="adminUsersContainer" style="margin-top:12px;"></div>
      <button class="btn btn-secondary" onclick="closeModals()">ዝጋ</button>
    </div>
  </div>

  <script>
    const tg = window.Telegram?.WebApp;
    if (tg) tg.expand();

    const socket = io();
    let myUser = null;
    let myCard = null;
    let myMarked = ['FREE'];

    const tgUser = tg?.initDataUnsafe?.user;
    socket.emit('registerUser', {
      id: tgUser?.id || localStorage.getItem('bingo_uid') || Math.floor(100000 + Math.random() * 900000),
      name: tgUser?.first_name || 'ተጫዋች'
    });

    socket.on('userData', (user) => {
      myUser = user;
      localStorage.setItem('bingo_uid', user.id);
      document.getElementById('userName').innerText = user.name + ' (ID: ' + user.id + ')';
      document.getElementById('modalUserId').innerText = user.id;
      document.getElementById('userBalance').innerText = user.balance + ' ብር';
    });

    socket.on('refreshUserIfMatch', (updated) => {
      if (myUser && updated.id === myUser.id) {
        myUser = updated;
        document.getElementById('userBalance').innerText = updated.balance + ' ብር';
      }
    });

    socket.on('stateUpdate', (state) => {
      document.getElementById('potAmount').innerText = state.pot;
      const statusEl = document.getElementById('gameStatusText');
      const ballEl = document.getElementById('currentBall');

      if (state.status === 'WAITING') {
        statusEl.innerText = '⏳ ጨዋታው በ ' + state.countdown + ' ሴኮንድ ውስጥ ይጀምራል (' + state.playerCount + ' ተጫዋቾች)';
        ballEl.innerText = state.countdown;
        document.getElementById('buyBtn').style.display = myCard ? 'none' : 'block';
        document.getElementById('bingoBtn').style.display = 'none';
      } else if (state.status === 'PLAYING') {
        statusEl.innerText = '🔥 ጨዋታው ተጀምሯል! (' + state.drawnNumbers.length + '/75 ቁጥሮች ወጥተዋል)';
        ballEl.innerText = state.currentNumber || '--';
        document.getElementById('buyBtn').style.display = 'none';
        document.getElementById('bingoBtn').style.display = myCard ? 'block' : 'none';
      } else if (state.status === 'ENDED') {
        statusEl.innerText = state.winner
          ? '🎊 አሸናፊ: ' + state.winner.name + ' (' + state.winner.amount + ' ብር)!'
          : 'ጨዋታው አልቋል! አዲስ ዙር እየተጀመረ ነው...';
        myCard = null;
        myMarked = ['FREE'];
      }

      const recent = state.drawnNumbers.slice(-6).reverse();
      document.getElementById('recentBalls').innerHTML = recent.map(n => '<div class="mini-ball">' + n + '</div>').join('');
    });

    socket.on('cardAssigned', (card) => {
      myCard = card;
      myMarked = ['FREE'];
      renderCard();
    });

    socket.on('markedUpdate', (marked) => {
      myMarked = marked;
      renderCard();
    });

    function renderCard() {
      if (!myCard) return;
      const grid = document.getElementById('bingoGrid');
      grid.innerHTML = '';
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 5; c++) {
          const val = myCard[r][c];
          const div = document.createElement('div');
          div.className = 'cell' + (val === 'FREE' ? ' free marked' : (myMarked.includes(val) ? ' marked' : ''));
          div.innerText = val;
          div.onclick = () => {
            if (val !== 'FREE') socket.emit('markNumber', val);
          };
          grid.appendChild(div);
        }
      }
    }

    function buyCard() { socket.emit('buyCard'); }
    function claimBingo() { socket.emit('claimBingo'); }
    function openWallet() { document.getElementById('walletModal').style.display = 'flex'; }
    function openAdmin() { document.getElementById('adminModal').style.display = 'flex'; }
    function closeModals() {
      document.getElementById('walletModal').style.display = 'none';
      document.getElementById('adminModal').style.display = 'none';
    }

    function loadAdminUsers() {
      const password = document.getElementById('adminPassInput').value;
      socket.emit('adminAction', { password, type: 'GET_USERS' });
    }

    socket.on('adminUsersList', (list) => {
      const container = document.getElementById('adminUsersContainer');
      container.innerHTML = list.map(u => 
        '<div class="user-row">' +
          '<div><b>' + u.name + '</b><br><span style="color:#94a3b8;">ID: ' + u.id + ' | ' + u.balance + ' ብር</span></div>' +
          '<div>' +
            '<button style="background:#10b981;border:none;padding:6px 10px;border-radius:8px;font-weight:700;" onclick="changeBal(\'' + u.id + '\', 50)">+50</button> ' +
            '<button style="background:#ef4444;color:white;border:none;padding:6px 10px;border-radius:8px;font-weight:700;" onclick="changeBal(\'' + u.id + '\', -50)">-50</button>' +
          '</div>' +
        '</div>'
      ).join('');
    });

    function changeBal(targetId, amount) {
      const password = document.getElementById('adminPassInput').value;
      socket.emit('adminAction', { password, type: 'UPDATE_BALANCE', targetId, amount });
    }

    socket.on('toast', (msg) => {
      const t = document.getElementById('toast');
      t.innerText = msg;
      t.style.display = 'block';
      setTimeout(() => { t.style.display = 'none'; }, 3500);
    });
  </script>
</body>
</html>`);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Holy Bingo running on port ' + PORT));
        
