/**
 * syncSeaportOrders.js — ApeChain On-Chain Seaport Sync (ACTIVE ONLY)
 */

import { ethers } from "ethers";
import fetch from "node-fetch";
import dotenv from "dotenv";
dotenv.config();

/* -----------------------------------------------------------
   ENV CHECK
----------------------------------------------------------- */

const BACKEND_URL = process.env.BACKEND_URL;
const NFT_CONTRACT_ADDRESS = process.env.NFT_CONTRACT_ADDRESS;
const SEAPORT_CONTRACT_ADDRESS = process.env.SEAPORT_CONTRACT_ADDRESS;
const FROM_BLOCK = process.env.FROM_BLOCK ? parseInt(process.env.FROM_BLOCK) : 0;

if (!BACKEND_URL || !NFT_CONTRACT_ADDRESS || !SEAPORT_CONTRACT_ADDRESS) {
  console.error("❌ Missing env variables (BACKEND_URL, NFT_CONTRACT_ADDRESS, SEAPORT_CONTRACT_ADDRESS)");
  process.exit(1);
}

/* -----------------------------------------------------------
   MULTI-RPC FAILOVER
----------------------------------------------------------- */

const RPC_LIST = [
  process.env.APECHAIN_RPC,
  "https://rpc.apechain.com/http",
  "https://apechain.drpc.org",
  "https://33139.rpc.thirdweb.com",
];

let provider = null;

async function initProvider() {
  console.log("🔌 RPC provider test başlanır...");

  for (const rpc of RPC_LIST) {
    if (!rpc) continue;
    try {
      const p = new ethers.providers.JsonRpcProvider(rpc);
      await p.getBlockNumber();
      console.log("✅ RPC işləyir:", rpc);
      provider = p;
      break;
    } catch (e) {
      console.warn("❌ RPC alınmadı:", rpc, "-", e.message);
    }
  }

  if (!provider) {
    console.error("💀 Heç bir RPC işləmədi!");
    process.exit(1);
  }
}

/* -----------------------------------------------------------
   SEAPORT ABI-lər (OrderValidated only)
----------------------------------------------------------- */

const seaportABI = [
  "event OrderValidated(bytes32 indexed orderHash, address indexed offerer, address indexed zone)"
];

let seaportContract;

/* -----------------------------------------------------------
   BACKEND POST
----------------------------------------------------------- */

async function postOrderEvent(payload) {
  try {
    const res = await fetch(`${BACKEND_URL}/api/order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      console.log("❌ Backend rejected:", res.status, await res.text());
      return false;
    }
    return true;
  } catch (e) {
    console.log("❌ Backend error:", e.message);
    return false;
  }
}

/* -----------------------------------------------------------
   CHUNKED QUERY SYSTEM
----------------------------------------------------------- */

const CHUNK = 10000;

async function queryInChunks(callback, from, to) {
  let start = from;

  while (start <= to) {
    const end = Math.min(start + CHUNK, to);
    console.log(`🔍 Chunk scan: ${start} → ${end}`);

    try {
      await callback(start, end);
    } catch (e) {
      console.log("⚠️ Chunk error:", e.message);
    }

    start = end + 1;
  }
}

/* -----------------------------------------------------------
   MAIN
----------------------------------------------------------- */

let totalActive = 0;

async function main() {
  console.log("🚀 On-chain Seaport Sync başladı...\n");

  await initProvider();
  console.log("🔗 İstifadə olunan RPC:", provider.connection?.url || provider.connection);

  seaportContract = new ethers.Contract(SEAPORT_CONTRACT_ADDRESS, seaportABI, provider);

  const latestBlock = await provider.getBlockNumber();
  console.log(`🔎 Blok aralığı: ${FROM_BLOCK} → ${latestBlock}\n`);

  /* -----------------------------------------------------------
     1) OrderValidated — ACTIVE LISTINGS
  ----------------------------------------------------------- */
  await queryInChunks(async (start, end) => {
    const filter = seaportContract.filters.OrderValidated();
    const events = await seaportContract.queryFilter(filter, start, end);

    if (events.length) console.log(`ℹ️ Found ${events.length} OrderValidated events in ${start}-${end}`);

    for (const ev of events) {
      try {
        const args = ev.args || {};
        const orderHash = args.orderHash;
        const offerer = args.offerer?.toLowerCase();

        const payload = {
          tokenId: null,
          price: null,
          sellerAddress: offerer || null,
          buyerAddress: null,
          seaportOrder: { orderHash: orderHash },
          orderHash: orderHash,
          image: null,
          nftContract: NFT_CONTRACT_ADDRESS,
          marketplaceContract: SEAPORT_CONTRACT_ADDRESS,
          status: "active",
          onChainBlock: ev.blockNumber
        };

        if (await postOrderEvent(payload)) {
          totalActive++;
          console.log(`🟢 Active listing saved: ${orderHash}`);
        } else {
          console.log(`⚠ Failed to save active listing: ${orderHash}`);
        }
      } catch (e) {
        console.log("⚠️ Error handling OrderValidated event:", e.message);
      }
    }
  }, FROM_BLOCK, latestBlock);

  console.log("\n🎉 On-chain Seaport Sync tamamlandı!");
  console.log(`🟢 Sync edilmiş Active (OrderValidated) : ${totalActive}`);
}

/* -----------------------------------------------------------
   RUN
----------------------------------------------------------- */

main().catch(err => {
  console.error("💀 Fatal:", err);
  process.exit(1);
});
