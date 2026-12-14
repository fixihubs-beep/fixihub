const token = "8787448987:AAHEQFVImVDclN7KiVUJgZknXaAv4KZkoNg";
const chatId = "-1003706909501";
const topics = {
  LOGIN: 2,
  FEEDBACK: 4,
  ORDER: 6,
  PAYMENT: 8,
};

async function testTelegram() {
  console.log("Checking Bot details (getMe)...");
  const meRes = await fetch(`https://api.telegram.org/bot${token}/getMe`);
  const meData = await meRes.json();
  console.log("getMe response:", JSON.stringify(meData, null, 2));

  if (!meData.ok) {
    console.error("Bot token invalid or Telegram API error!");
    return;
  }

  console.log("\nAttempting to send a test message to Chat ID:", chatId);

  // Test 1: Send to General topic (or without topic if supported)
  // Test 2: Send to LOGIN topic (thread 2)
  for (const [topicName, threadId] of Object.entries(topics)) {
    console.log(`\nSending message to topic ${topicName} (message_thread_id: ${threadId})...`);
    const payload = {
      chat_id: chatId,
      message_thread_id: threadId,
      text: `🧪 [FIXIHUB Test] Connected to Telegram!\nTopic: ${topicName} (#${threadId})\nTimestamp: ${new Date().toISOString()}`,
    };

    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      console.log(`Topic ${topicName} response:`, JSON.stringify(data, null, 2));
    } catch (e) {
      console.error(`Failed to send to topic ${topicName}:`, e);
    }
  }
}

testTelegram().catch(console.error);
