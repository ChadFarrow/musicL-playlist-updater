/**
 * Songs that old shows name by a feed GUID their album no longer has, so an app
 * cannot find them. A show does not correct its old episodes, so the playlists
 * write the album's current GUID instead (Chad, 2026-12-21: the playlists are
 * archival, so update them where we can prove it).
 *
 * This decides which artist an app pays. A row is per song (item GUID), and each
 * one was checked by hand on 2026-12-20:
 * - Podcast Index has no feed for the old GUID,
 * - the current feed is in Podcast Index and its live XML holds the item GUID,
 * - the show's own chapter or notes (or, for "Yellow", the page of the boosted
 *   track) name the song or the artist, for at least one play of it.
 * The candidates came from https://musicindex.org/?browse=guid-pairs. Nothing
 * reads that page at run time. Check a new row the same way before you add it.
 *
 * Left out, not proven: "Utah Snow" (IAM; Podcast Index has neither feed) and
 * the Fable song of Flow Gnar's "Tomorrow Not Guaranteed" (the show wrote the
 * album's feed GUID as the item GUID, so no feed has that item; the two values
 * swapped give "Samsara", but the show's notes say "War").
 */
export const MOVED_SONGS = [
  {
    // Everything Is Lit, Fletcher and Blaney
    old: '659f95a4-1291-5e03-ab86-2deac518f652',
    current: 'd518a5ad-4df1-413e-a4a4-f2c7e146e650',
    songs: {
      '1333ba00-5ecc-4cc9-bc84-286a7a296491': 'CDTC',
      '41b87682-a10e-4830-b612-6a98eab5040a': 'Worth Fighting For',
      '7470d39e-6a8a-4356-9349-b9887d0970be': 'Hardware Store Lady',
      '9ee4bfee-0359-4454-b1dc-b68c6f67e2ec': 'Autistic Girl',
      'c3676f74-777f-4930-88db-44fff3926ad2': 'Lady of the Evening feat. Laurien Rose',
      'ce47a801-85c7-4348-9ec5-62827af8d405': 'Why Not',
      'f01f1701-c54a-47c9-86f5-04002acc4130': 'Diaper In the Road'
    }
  },
  {
    // Bloodshot Lies - The Album, The Doerfels
    old: '5a95f9d8-35e3-51f5-a269-ba1df36b4bd8',
    current: 'a1077af6-602b-5daf-957b-68a65a03cad1',
    songs: {
      '24d8aa8b-317c-4f03-86d2-65c454370fb8': 'Movie (album version)',
      '7c823adf-1e53-4df1-98c0-979da81ec916': 'Bloodshot Lies Funky',
      '822d7113-eab2-4857-82d2-cc0c1a52ce2b': 'Heartbreak (album version)',
      '91db4cd2-b87e-447e-8a54-b3d227a32e27': 'Still A Man (album version)',
      'eedcdd6d-aa59-42ac-b15c-60bcfa18d4a7': 'My Brother'
    }
  },
  {
    // ovvr not unndr, ovvrdos
    old: '3b20c1d7-6000-570f-8748-a4aab5a43921',
    current: '8b41f7f4-2cc3-5a03-90f5-6c54e92bc96b',
    songs: {
      '0702b25c-3760-45ad-84aa-21a14df69da1': 'Intro (ft. ThatLarryShow)',
      'd7849f35-0e00-4a43-997b-9b416d0dd571': 'Chalupis'
    }
  },
  {
    // Them, The Doerfels
    old: '75b2ec36-bf48-5950-a104-b77cafc8356b',
    current: 'b62cd990-782c-59b2-b894-be436e0d1774',
    songs: {
      '0f2554df-e076-40d0-bd92-bc48c6e9a9c8': 'Yellow',
      '9ac3be63-c9a3-4065-88fe-5f07006a1abe': 'Rule The World',
      'db907cbb-8f8f-4323-8e8a-93695fe98398': 'Goodbye Stranger'
    }
  },
  {
    // Everything Is Lit Remixes, Fletcher and Blaney
    old: '31b7a861-a636-501c-b29a-4100231145f0',
    current: '62d41c72-d06c-49e4-bb1f-e59f32c3a397',
    songs: {
      '8555ac1f-64a7-47bf-9954-54047d043d77': 'Diaper In the Road (Rolled Up Mix)'
    }
  },
  {
    // Everything Is Lit, Fletcher and Blaney
    old: 'b318b6bb-efaf-59c9-8a41-fba1448475c2',
    current: 'd518a5ad-4df1-413e-a4a4-f2c7e146e650',
    songs: {
      'c3676f74-777f-4930-88db-44fff3926ad2': 'Lady of the Evening feat. Laurien Rose'
    }
  },
  {
    // Stay Awhile, Able and The Wolf
    old: 'd46367eb-be3c-548a-9c27-fbf1dcf27f30',
    current: 'acddbb03-064b-5098-87ca-9b146beb12e8',
    songs: {
      '08ddd646-7adb-49b6-b6df-fbc684622926': 'One Christmas',
      '510f7879-071f-468b-91e1-d9766831bd9d': 'Willow Brown (ft. Scream Mail)',
      '8958b128-e10b-4132-975c-65df41bb45ec': 'Like Wine',
      'baa182e9-d088-4cc1-a3f7-e4af48ff112a': 'Stay Awhile',
      'c7003607-233e-40e8-b2fa-6465127d0076': 'Makin\' Beans'
    }
  },
  {
    // Through The Mic - Single, Elijah Lied
    old: 'd6fe0d1c-bd8d-552b-ac66-cce620391810',
    current: 'ff59d578-2f7f-56e4-b38d-b0c0f3ab799c',
    songs: {
      'cf8a54a4-5cc2-4263-9ee2-a8d99697578a': 'Through The Mic'
    }
  },
  {
    // all in a day, Elijah Lied
    old: '6fde038d-3585-5d28-93e5-aabe48fd7fa6',
    current: '25f3e971-453c-507a-97e8-800f38f56415',
    songs: {
      '1f78d51e-62a9-45ce-87dc-3c1b5b3ae642': 'all in a day(intro)',
      'd268104c-0497-4796-88b2-46e5e212b558': 'imagine',
      'f7172a6c-be54-4776-b8a8-50b27130d5e9': 'all in a day'
    }
  },
  {
    // Singles, Frankie Peroni
    old: '87750227-32d0-5154-8944-a6c65cf57157',
    current: '7b2228f8-9963-483d-8741-1b6f37f830c4',
    songs: {
      '98b2eec4-9f9a-40ec-8885-f872bc6bc419': 'How Will I Know What I Like (Until I Do It To You?)'
    }
  },
  {
    // Seaforth Road, Frankie Peroni
    old: 'd2d47563-f238-5501-a3e5-537e33917926',
    current: 'd9bdd845-750f-5cc3-a3cd-36edcde2671a',
    songs: {
      '8428c78d-dedc-495f-a74e-b241d56d49fb': 'Nonsensical',
      'ac59aae2-b44c-4aab-b897-f3064db7b3ef': 'The Things You See When You Don\'t Have Your Gun'
    }
  },
  {
    // Kill The MF Beat - Single, Elijah Lied
    old: '01128ba4-19c4-53d4-b209-d4a7ece8b889',
    current: '2b05d37c-fac5-5ae3-a5ad-3a9662038487',
    songs: {
      'e83408c9-9940-42e9-9fcf-fcb99d47cb5c': 'Kill The MF Beat'
    }
  },
  {
    // M0mma(take one) - Single, Elijah Lied
    old: '902ae9db-c74b-5fd4-bcf1-d206c19479b4',
    current: '64645682-dbe0-5bc0-b52b-9f662d0b38d9',
    songs: {
      '14beeb57-d5db-4e7d-a686-426b67c6f0a8': 'M0mma(take one)'
    }
  },
  {
    // Seaforth Road, Frankie Peroni
    old: 'c4390153-0a19-5d75-8b14-9ac5af76dbd5',
    current: 'd9bdd845-750f-5cc3-a3cd-36edcde2671a',
    songs: {
      'ac59aae2-b44c-4aab-b897-f3064db7b3ef': 'The Things You See When You Don\'t Have Your Gun'
    }
  },
  {
    // Good Enough (Single), Nathan Abbott
    old: '385c4956-1e53-57b2-bf8f-977f737cc401',
    current: 'cfcabfcf-fdf1-556b-8955-94d48dbb6dcb',
    songs: {
      'fe3f3da0-81e4-4b9a-b58d-b5ab5ad64d04': 'Good Enough'
    }
  },
  {
    // Fall Apart, inc mo
    old: '38f290e4-e6d6-52d0-a52b-9fd9948e7dc8',
    current: 'b30ef461-c527-55cf-9009-a8e9ddcd8aa8',
    songs: {
      'c2eeed20-1c5e-4e05-a4a9-30e8521207db': 'Fall Apart'
    }
  },
  {
    // You're All I Need To Get By (Instrumental), Absolut Absolem
    old: '5d7cffa8-35b5-5e3a-8368-15accda89feb',
    current: '1da64be7-c0d0-58ef-a4f7-a1646a51a4c3',
    songs: {
      'c4a2fe30-00ce-4c9f-9ab5-d3fb5192a565': 'You\'re All I Need To Get By (Instrumental)'
    }
  },
  {
    // Imaginary Friends, Will Mack
    old: '6783ed8f-08da-5d80-bf8a-815eb3cd89f2',
    current: '7073ecc7-24c8-5767-a8ae-b75d7e32b2df',
    songs: {
      '8674204a-f4d9-4619-b166-2405122e299f': 'Monster Under My Bed'
    }
  },
  {
    // Beach Trash, Tso Big
    old: 'a0e2112b-1972-4ae2-84b5-c70df89bd909',
    current: '0653114c-dd08-5f36-863d-009d56bccb8d',
    songs: {
      '1ae5633e-44c4-458b-b338-5f3578d035fe': 'Twang Peaks'
    }
  },
  {
    // ovvr not unndr, ovvrdos
    old: 'b1d0471d-c9dc-4dfe-8c66-1593143c8142',
    current: '8b41f7f4-2cc3-5a03-90f5-6c54e92bc96b',
    songs: {
      '9691e33a-4222-4178-9748-6064f4db30af': 'Rice and Beaner (ft. Cactus Man)'
    }
  },
  {
    // Two Ships, Ainsley Costello
    old: 'd4173781-d8ad-5ee6-af5d-28f84726bf55',
    current: 'c59cad2b-1733-5806-83ad-3c53bbda4630',
    songs: {
      '04cead49-6aab-46ca-af7e-01c51c3bddbf': 'Two Ships'
    }
  },
  {
    // Singles, Frankie Peroni
    old: 'e03f8daf-edcf-508f-bb68-332b02e82caf',
    current: '7b2228f8-9963-483d-8741-1b6f37f830c4',
    songs: {
      '98b2eec4-9f9a-40ec-8885-f872bc6bc419': 'How Will I Know What I Like (Until I Do It To You?)'
    }
  },
  {
    // Them, The Doerfels
    old: 'e4ce7211-2982-5d6e-a20d-9ddd46bb893b',
    current: 'b62cd990-782c-59b2-b894-be436e0d1774',
    songs: {
      '9ac3be63-c9a3-4065-88fe-5f07006a1abe': 'Rule The World'
    }
  },
  {
    // Trickster, Fable
    old: 'f002a096-086e-48bb-8672-036b717d80ee',
    current: '04e812f9-1993-5aa1-9ab5-a9cf0cd81e82',
    songs: {
      '1ba72b21-95b7-4a78-8798-ef832eb30027': 'The Whip'
    }
  }
];

const CURRENT = new Map(
  MOVED_SONGS.flatMap(({ old, current, songs }) =>
    Object.keys(songs).map((itemGuid) => [`${old}:${itemGuid}`, current])
  )
);

/** The feed GUID to write for a song: the album's current one when it is proven, else the one given. */
export function currentFeedGuid(feedGuid, itemGuid) {
  return CURRENT.get(`${feedGuid}:${itemGuid}`) ?? feedGuid;
}
