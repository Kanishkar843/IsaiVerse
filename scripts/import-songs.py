"""Import the lead melody from the CC0 Public Domain Song Anthology scores."""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import tempfile
import time
import urllib.request
import xml.etree.ElementTree as ET

SOURCE = 'https://dataverse.lib.virginia.edu/api/access/datafile/'
SONGS = [
    (3758, 'Twinkle, Twinkle, Little Star', 'French traditional melody'),
    (4139, 'Mary Had a Little Lamb', 'American children’s song'),
    (3871, 'Frère Jacques', 'French round'),
    (4096, 'Row, Row, Row Your Boat', 'English-language round'),
    (4144, 'London Bridge', 'English nursery song'),
    (4095, 'Happy Birthday', 'American song'),
    (4245, 'Old MacDonald Had a Farm', 'American traditional song'),
    (3972, 'Auld Lang Syne', 'Scottish traditional song'),
    (4270, 'Amazing Grace', 'English-language hymn'),
    (3749, 'Greensleeves', 'English traditional melody'),
    (4051, 'Shenandoah', 'American traditional song'),
    (4275, 'Scarborough Fair', 'English traditional ballad'),
    (4119, 'Simple Gifts', 'American Shaker song'),
    (3832, 'Loch Lomond', 'Scottish traditional song'),
    (4109, 'My Bonnie Lies over the Ocean', 'Scottish traditional song'),
    (3926, 'Silent Night', 'Austrian carol'),
    (4188, 'Deck the Halls', 'Welsh traditional melody'),
    (4004, 'Jingle Bells', 'American seasonal song'),
    (4317, 'Good King Wenceslas', 'Traditional carol'),
    (4018, 'Adeste Fideles', 'Latin hymn'),
    (4167, 'Aloha ʻOe', 'Hawaiian song'),
    (3778, 'Annie Laurie', 'Scottish song'),
    (4273, 'La Paloma', 'Spanish habanera'),
    (3897, 'O Sole Mio', 'Neapolitan song'),
    (4323, 'My Wild Irish Rose', 'American popular song'),
    (3853, 'Beautiful Dreamer', 'American parlor song'),
    (4069, 'Daisy Bell', 'English-language popular song'),
    (4123, 'Brahms’ Lullaby', 'German lullaby'),
    (3839, 'When the Saints Go Marching In', 'American traditional song'),
    (3921, 'Waltzing Matilda', 'Australian folk song'),
]
STEPS = dict(zip('CDEFGAB', (0, 2, 4, 5, 7, 9, 11)))


def fetch(file_id, cache):
    path = cache / f'{file_id}.xml'
    if path.exists():
        return path.read_bytes()
    for attempt in range(3):
        try:
            with urllib.request.urlopen(f'{SOURCE}{file_id}', timeout=25) as response:
                content = response.read(2_000_000)
            ET.fromstring(content)
            path.write_bytes(content)
            return content
        except (OSError, ET.ParseError):
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


def measure_tracks(part):
    tracks = defaultdict(list)
    measure_start = 0.0
    divisions = 1
    for measure in part.findall('measure'):
        cursor = maximum = measure_start
        for item in measure:
            if item.tag == 'attributes':
                divisions = int(item.findtext('divisions', str(divisions)))
            elif item.tag in ('backup', 'forward'):
                direction = -1 if item.tag == 'backup' else 1
                cursor += direction * int(item.findtext('duration', '0')) / divisions
                maximum = max(maximum, cursor)
            elif item.tag == 'note' and item.find('grace') is None:
                length = int(item.findtext('duration', '0')) / divisions
                if item.find('chord') is not None:
                    continue
                if item.find('pitch') is not None and length > 0:
                    pitch = item.find('pitch')
                    midi = 12 * (1 + int(pitch.findtext('octave'))) + STEPS[pitch.findtext('step')]
                    midi += int(float(pitch.findtext('alter', '0')))
                    lyric = item.find('lyric/text') is not None
                    flags = {tie.get('type') for tie in item.findall('tie')}
                    key = (item.findtext('staff', '1'), item.findtext('voice', '1'))
                    tracks[key].append((cursor, length, midi, lyric, flags))
                cursor += length
                maximum = max(maximum, cursor)
        measure_start = maximum
    return tracks.values()


def melody(score):
    leads = [track for part in score.findall('part') for track in measure_tracks(part) if len(track) >= 5]
    preferred = max(leads, key=lambda track: sum(note[3] for note in track))
    notes = []
    for start, length, midi, _, flags in preferred:
        if notes and 'stop' in flags and notes[-1][2] == midi and abs(start - sum(notes[-1][:2])) < 1e-5:
            notes[-1][1] += length
        else:
            notes.append([start, length, midi])
    notes.sort()
    first = notes[0][0]
    key = score.find('.//attributes/key')
    tonic_class = 7 * int(key.findtext('fifths', '0')) % 12 if key is not None else notes[-1][2] % 12
    if key is not None and key.findtext('mode') == 'minor':
        tonic_class = (tonic_class + 9) % 12
    pitches = sorted(note[2] for note in notes)
    center = pitches[len(pitches) // 2] - 4
    tonic_midi = tonic_class + 12 * round((center - tonic_class) / 12)

    return [[round(start - first, 5), round(length, 5), midi - tonic_midi] for start, length, midi in notes]


def import_book(cache):
    with ThreadPoolExecutor(max_workers=5) as pool:
        scores = pool.map(lambda song: fetch(song[0], cache), SONGS)
        return [dict(fileId=file_id, title=title, origin=origin,
                     composer=score.findtext('identification/creator', '').strip(), notes=melody(score))
                for (file_id, title, origin), score in zip(SONGS, map(ET.fromstring, scores))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, help='Keep downloaded score files in this directory.')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temporary:
        cache = args.cache or Path(temporary)
        cache.mkdir(parents=True, exist_ok=True)
        catalogue = import_book(cache)
    destination = Path(__file__).resolve().parents[1] / 'src' / 'songbook.json'
    destination.write_text('[\n' + ',\n'.join(json.dumps(item, ensure_ascii=False, separators=(',', ':'))
                                             for item in catalogue) + '\n]\n', encoding='utf-8')
    print(f'Imported {len(catalogue)} songs and {sum(len(song["notes"]) for song in catalogue)} notes.')


if __name__ == '__main__':
    main()
