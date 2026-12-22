// What may reach the congregation without the operator (v1.12.2). Every
// sentence is given to the real detection route as it is heard: word by word,
// then finished; with nothing on screen, and with a verse on screen.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');

let server, base;
test.before(async () => {
  for (const k of ['GROQ_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) process.env[k] = '';
  const app = express();
  app.use(express.json());
  app.locals.broadcast = () => {};
  app.use('/api', require('../routes/detect'));
  await new Promise(r => { server = app.listen(0, '127.0.0.1', r); });
  base = 'http://127.0.0.1:' + server.address().port + '/api/detect';
});
test.after(() => server.close());

const ask = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
// the first moment the page would put something up by itself, or null
async function shows(sentence, current) {
  await ask('/reset', {});
  const words = sentence.split(' ');
  for (let i = 2; i <= words.length; i++) {
    const said = words.slice(0, i).join(' ');
    const r = await ask('', { text: said.split(' ').slice(-14).join(' '), said, fast: true, interim: true, cues: true, current });
    if (r.tier === 'project' && !r.unsettled) return { live: i, reference: r.verseData.reference };
  }
  const r = await ask('', { text: sentence, fast: true, via: 'captions', cues: true, current });
  return r.tier === 'project' ? { live: false, reference: r.verseData.reference } : null;
}
const ON_AIR = { book: 'Romans', chapter: 12, verse: 1, translation: 'KJV' };

// Names, times, counts, hymns; and verses named without being asked for
const NOT_FOR_THE_SCREEN = [
  "Mark 5:30 is when we are meeting at the gate",
  "I told Mark at 5:30 to come and pick me up",
  "John 3 people are waiting for you outside",
  "my friend John is 16 years old today",
  "James 1 of our ushers will help you",
  "Matthew has 5 children and 3 of them are here",
  "Peter 2 of your friends came yesterday",
  "Daniel 6 members of the choir are absent",
  "the service starts at 8:30 and ends at 11:15",
  "Luke scored 3 goals and we won 4 2",
  "job 1 is to clean the hall job 2 is the chairs",
  "the acts 2 of them committed were terrible",
  "numbers 10 to 20 please come forward",
  "we sold 3 16 inch monitors",
  "Ruth 2 minutes please and then we close",
  "Joel 2 services this Sunday",
  "turn to page 23 verse 4 of the hymn book",
  "I am not going to read John 3:16 today because you know it",
  "if you go home and read John 3:16 you will see",
  "last week we read Romans 8:28 together",
  "tomorrow we will look at Romans 8:28",
  "somebody asked me about Leviticus 18:22 the other day",
  "don't open to Romans 8:28 yet",
  "it is not John 3:16 it is another one",
  "was it John 3:16 or John 3:17",
  "I think it is John 3:16 or so",
  "Esther 4 weeks ago you called me",
  "Titus 1 bread is not enough for us",
  "Amos 5 thousand naira is missing",
  "Micah 6 8 9 10 count with me",
  "the kings 2 of them died in battle",
  "hymn 23 verse 1",
  "psalm singers please stand",
  "songs 2 3 and 4 on the list",
  "Philip 4 of us are going",
  "Nehemiah 1 on 1 with the pastor",
  "revelation 3 things God showed me this week",
  "verse 8 of the song please",
  "next verse of the song please choir",
  "the next verse of that hymn is my favourite",
  "number 8 verse 2 of the hymn",
  "people like to quote Jeremiah 29:11 but listen",
  "as I said yesterday Romans 8:28 is powerful",
  "my wife texted me Psalm 91:1 this morning",
  "we are not turning to John 3:16 now",
  "on Friday I read Psalm 23:1 to him",
  "who can tell me what Romans 8:28 says",
  "next verse of the hymn",
  "he told me John 3:16 was his favourite",
  "the price is John 200 and Mark 150",
  "song number 3 verse 2 please",
  "Mark 10 is the bus that goes to the church",
  "my son Daniel turned 9 on 3 of March",
  "I will send you Philippians 4:13 on WhatsApp",
  "she has Jeremiah 29:11 tattooed on her arm",
  "the sermon on John 4:24 is in the bookshop",
  "we stopped at Acts 2:4 the last time we met",
  "Romans 8:28 is written on the wall of my office",
  "I was reading Genesis 12:2 in the plane",
  "brother Samuel 1 of the elders will pray",
  "some churches have never opened Joel 2:28",
  "I preached from Isaiah 6:1 when I was in London",
  "the next chapter of my life begins today",
  "God is opening a new chapter for you",
  "go back to your seat please",
  "verse 2 of the national anthem",
  "chapter 4 of my book is about prayer",
  "why do they always use Malachi 3:8 for offering",
  "I could have read Psalm 1:1 but there is no time",
  "John 3:16 T-shirts are on sale outside",
  "Matthew 7:1 is the most abused scripture",
  "we have 2 Timothy in this church and 3 John",
  "come back at 2:30 Peter will be waiting",
  "move on with your life my sister",
  "are you the next chapter of this ministry",
  "after service we will discuss Romans 13:1",
  "my grandmother recited Psalm 23:1 every morning before breakfast",
  "there is a song from Isaiah 40:31 that we sing",
  "the choir practised Psalm 150:6 on their own",
  "he preached Ezekiel 37:4 at the crusade in Ibadan",
  "Malachi 3:10 has been misused by many pastors",
  "I have a problem with how they explain Mark 16:18 these days",
  "Job 1:21 was what kept me going when I lost my father",
  "John 11:35 is the shortest verse in the Bible",
  "this is not a Joshua 1:9 kind of morning",
  "in my notes I wrote Luke 6:38 and underlined it",
  "the theme of the conference was Haggai 2:9",
  "Proverbs 31:10 women please stand up",
  "we named the building Genesis 28:17",
  "you can check Ephesians 6:1 when you have time",
  "I nearly quoted 1 Timothy 6:10 at him",
  "my phone number ends with 3 16 John",
  "both Matthew 5:3 and I are happy today",
  "the teenagers memorised Romans 12:2 in their class",
  "give Mark 2 plates and give Luke 3 plates",
  "I love Zephaniah 3:17 so much",
];
const FOR_THE_SCREEN = [
  "turn with me to John 3:16 for God so loved the world",
  "Romans chapter 8 verse 28 and we know that all things",
  "the book of Psalms chapter 23 verse 1 the Lord is my shepherd",
  "let us open our bibles to first Corinthians 13 verse 4 charity suffereth long",
  "please read Ephesians 2 verse 8 for by grace",
  "Isaiah 40 verse 31 but they that wait",
  "somebody shout amen now Hebrews 11 verse 1 now faith is the substance",
  "second Timothy 3 verse 16 all scripture is given",
  "I do not know about you but turn with me to John 3:16 for God so loved",
  "tonight our text is Romans 12 verse 1 I beseech you therefore",
  "the Bible says in Galatians 5 verse 22 but the fruit of the Spirit",
  "now look at Proverbs 3 verse 5 trust in the Lord",
  "if you have your Bible open it with me to Genesis 1:1 in the beginning God",
  "John 14 verse 6 Jesus saith unto him",
  "Song of Solomon 2 verse 4 he brought me to the banqueting",
  "Hebrews chapter 4 verse 12 for the word of God is quick",
  "come with me to the gospel of Luke 4 verse 18 the Spirit of the Lord",
  "first Peter 5 verse 7 casting all your care upon him",
  "can we all read Joshua 1:8 this book of the law",
  "I want to show you something in Micah 6 verse 8 he hath shewed thee",
  "our anchor scripture is Isaiah 60 verse 1 arise shine for thy light",
  "look with me at Colossians 3:23 and whatsoever ye do",
  "John chapter 10 verse 10 the thief cometh not",
  "and it is in Deuteronomy 28 verse 13 the Lord shall make",
  "Matthew 5 verse 14 ye are the light",
  "Genesis 1 verse 1 in the beginning God created the heaven",
  "please everyone open to Revelation 3 verse 20 behold I stand at the door",
  "let us look at James 1 verse 5 if any of you lack wisdom",
  "the word of God says in Hosea 4 verse 6 my people are destroyed",
  "go with me to Acts 1 verse 8 but ye shall receive power",
  "Jesus said in John 8 verse 32 and ye shall know the truth",
  "join me in Habakkuk 2 verse 2 write the vision",
  "Philippians 4 verse 13 I can do all things through Christ",
  "2 Chronicles 7 verse 14 if my people which are called by my name",
  "let me read Psalm 121 verse 1 I will lift up mine eyes",
  "we are reading from Nehemiah 8 verse 10 the joy of the Lord",
  "Ephesians 2 verse 8 says for by grace are ye saved",
];

test('nothing but a verse asked for goes up by itself', async () => {
  const wrong = [];
  for (const current of [undefined, ON_AIR]) for (const s of NOT_FOR_THE_SCREEN) {
    const up = await shows(s, current);
    if (up) wrong.push(`${s} → ${up.reference}`);
  }
  assert.deepStrictEqual(wrong, []);
});

test('a verse asked for goes up while the sentence is still being said', async () => {
  for (const s of FOR_THE_SCREEN) {
    const up = await shows(s, ON_AIR);
    assert.ok(up, s);
    assert.ok(up.live, 'only at the end: ' + s);
  }
});

test('spoken commands move the screen; "of the song" and the like do not', async () => {
  for (const [s, ref] of [['next verse', 'Romans 12:2'], ['previous chapter', 'Romans 11:1'], ['jump to verse 8', 'Romans 12:8'], ['therefore by the mercies of God next verse', 'Romans 12:2']])
    assert.strictEqual(((await shows(s, ON_AIR)) || {}).reference, ref, s);
});
