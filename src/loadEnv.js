// 把 .env 載入 process.env,並以 .env 為真相來源(覆蓋 shell 既有變數)。
// override: true 防止開發者 ~/.zshrc 等全域 export 干擾本專案。
// Railway 生產環境沒有 .env 檔,dotenv 靜默跳過,Railway dashboard 設定的變數保持不變。
import dotenv from 'dotenv';
dotenv.config({ override: true });
