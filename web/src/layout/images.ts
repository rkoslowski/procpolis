import { compoundIdOf } from '../store/compounds';
import { CONTAINERS } from '../store/containers';
import {
  CONTAINER_IMAGES,
  containerImages,
  imageId,
  imageOfContainer,
  softwareFolders,
  type ContainerImage,
} from '../store/installed';
import type { ProcessStore } from '../store/processes';
import { count, describeSpace, heightOf, sizeOf, storages, totalOf } from './disk-space';
import { building, type Building, type Desk, type Section } from './quarter';

// Container images and where they are kept (ADR 0034): the back of the container terminal. Pure TypeScript, no DOM and no
// Three.js.

/** Processes and containers by the item of the image that they were made from. */
type Running = ReadonlyMap<string, { readonly people: number[]; readonly links: string[] }>;

function whatRuns({ store }: Desk, processes: ProcessStore): Running {
  const images = new Map<string, { people: number[]; links: string[] }>();
  for (const container of store.items(CONTAINERS)) {
    const item = imageOfContainer(store, container);
    if (item !== null) {
      const from = images.get(item) ?? { people: [], links: [] };
      const id = `containers/${container}`;
      for (const process of processes.byId.values()) {
        if (compoundIdOf(process.cgroup) === id) {
          from.people.push(process.id);
        }
      }
      from.links.push(id);
      images.set(item, from);
    }
  }
  return images;
}

function image(desk: Desk, one: ContainerImage, running: Running): Building {
  const { people = [], links = [] } = running.get(one.item) ?? {};
  const [name] = one.names;
  const isUsed = one.containers.length > 0;
  return building({
    id: imageId(one.item),
    // "registry.example.org/group/name:tag": the end says what it is.
    name:
      name === undefined ? `without a name (${one.id.slice(0, 12)})` : name.replace(/^.*\//, ''),
    height: heightOf(one.space.all),
    shade: name === undefined ? 'quiet' : 'plain',
    summary: [
      sizeOf(one.space.all),
      count(one.layers, 'layer'),
      isUsed ? count(one.containers.length, 'container') : '',
    ]
      .filter(Boolean)
      .join(', '),
    about: [
      'A container image: the files that a container starts with. It is made of layers, each with what one step of its making changed, and images that begin with the same steps share those layers.',
      describeSpace(one.space, 'other images'),
      name === undefined
        ? `It has no name: a newer image took it, or it was only a step on the way to another one.${isUsed ? '' : ' `podman image prune` offers to remove such images.'}`
        : '',
      isUsed ? 'Containers made from it are listed below, whether they run or not.' : '',
    ]
      .filter(Boolean)
      .join(' '),
    facts: desk.take(CONTAINER_IMAGES, one.item),
    people,
    links,
  });
}

/** The images, the folders that hold them, and how much space they take together. */
export function imageSections(desk: Desk, processes: ProcessStore): Section[] {
  const images = containerImages(desk.store);
  const running = whatRuns(desk, processes);
  const folders = softwareFolders(desk.store).filter(({ holds }) => holds !== 'Flatpak');
  const label = `${sizeOf(totalOf(folders))} of images`;
  return [
    {
      name: 'Container images',
      about:
        'The images from which Podman, toolbox and distrobox make containers: a stack each, the higher, the more disk space. Those of Docker are not read.',
      buildings: images.map((one) => image(desk, one, running)),
    },
    {
      name: 'Image storage',
      about: 'Where Podman keeps the layers of all images, each of them once.',
      buildings: storages(desk, folders, ({ user }) =>
        images.filter((one) => one.user === user).map(({ space }) => space),
      ).map((one) => ({ ...one, label })),
    },
  ];
}
