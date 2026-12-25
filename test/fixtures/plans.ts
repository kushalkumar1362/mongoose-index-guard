// Real explain results from MongoDB 8.2.1. Server details are removed.
export const plans = {
  findNoIndex: {
    queryPlanner: {
      namespace: 'shop.users',
      parsedQuery: {
        age: {
          $eq: 1,
        },
      },
      indexFilterSet: false,
      queryHash: '0637AF1A',
      planCacheShapeHash: '0637AF1A',
      planCacheKey: '41AB8F1F',
      optimizationTimeMillis: 0,
      maxIndexedOrSolutionsReached: false,
      maxIndexedAndSolutionsReached: false,
      maxScansToExplodeReached: false,
      prunedSimilarIndexes: false,
      winningPlan: {
        isCached: false,
        stage: 'LIMIT',
        limitAmount: 1,
        inputStage: {
          stage: 'COLLSCAN',
          filter: {
            age: {
              $eq: 1,
            },
          },
          direction: 'forward',
        },
      },
      rejectedPlans: [],
    },
    command: {
      find: 'users',
      filter: {
        age: 1,
      },
      limit: 1,
      $db: 'shop',
    },
  },
  findWithIndex: {
    queryPlanner: {
      namespace: 'shop.users',
      parsedQuery: {
        email: {
          $eq: 'a',
        },
      },
      indexFilterSet: false,
      queryHash: '2C2F10E4',
      planCacheShapeHash: '2C2F10E4',
      planCacheKey: 'F713C797',
      optimizationTimeMillis: 0,
      maxIndexedOrSolutionsReached: false,
      maxIndexedAndSolutionsReached: false,
      maxScansToExplodeReached: false,
      prunedSimilarIndexes: false,
      winningPlan: {
        isCached: false,
        stage: 'FETCH',
        inputStage: {
          stage: 'IXSCAN',
          keyPattern: {
            email: 1,
          },
          indexName: 'email_1',
          isMultiKey: false,
          multiKeyPaths: {
            email: [],
          },
          isUnique: false,
          isSparse: false,
          isPartial: false,
          indexVersion: 2,
          direction: 'forward',
          indexBounds: {
            email: ['["a", "a"]'],
          },
        },
      },
      rejectedPlans: [],
    },
    command: {
      find: 'users',
      filter: {
        email: 'a',
      },
      $db: 'shop',
    },
  },
  orOneSideIndexed: {
    queryPlanner: {
      namespace: 'shop.users',
      parsedQuery: {
        $or: [
          {
            age: {
              $eq: 1,
            },
          },
          {
            email: {
              $eq: 'a',
            },
          },
        ],
      },
      indexFilterSet: false,
      queryHash: 'D8E4CEE4',
      planCacheShapeHash: 'D8E4CEE4',
      planCacheKey: 'C5CCC75D',
      optimizationTimeMillis: 0,
      maxIndexedOrSolutionsReached: false,
      maxIndexedAndSolutionsReached: false,
      maxScansToExplodeReached: false,
      prunedSimilarIndexes: false,
      winningPlan: {
        isCached: false,
        stage: 'SUBPLAN',
        inputStage: {
          stage: 'COLLSCAN',
          filter: {
            $or: [
              {
                age: {
                  $eq: 1,
                },
              },
              {
                email: {
                  $eq: 'a',
                },
              },
            ],
          },
          direction: 'forward',
        },
      },
      rejectedPlans: [],
    },
    command: {
      find: 'users',
      filter: {
        $or: [
          {
            email: 'a',
          },
          {
            age: 1,
          },
        ],
      },
      $db: 'shop',
    },
  },
  aggregateNoIndex: {
    stages: [
      {
        $cursor: {
          queryPlanner: {
            namespace: 'shop.users',
            parsedQuery: {
              age: {
                $eq: 1,
              },
            },
            indexFilterSet: false,
            queryHash: '0637AF1A',
            planCacheShapeHash: '0637AF1A',
            planCacheKey: '41AB8F1F',
            optimizationTimeMillis: 0,
            maxIndexedOrSolutionsReached: false,
            maxIndexedAndSolutionsReached: false,
            maxScansToExplodeReached: false,
            prunedSimilarIndexes: false,
            winningPlan: {
              isCached: false,
              stage: 'COLLSCAN',
              filter: {
                age: {
                  $eq: 1,
                },
              },
              direction: 'forward',
            },
            rejectedPlans: [],
          },
        },
      },
      {
        $out: {
          coll: 'copy',
          db: 'shop',
        },
      },
    ],
    command: {
      aggregate: 'users',
      pipeline: [
        {
          $match: {
            age: 1,
          },
        },
        {
          $out: 'copy',
        },
      ],
      cursor: {},
      $db: 'shop',
    },
  },
  missingCollection: {
    queryPlanner: {
      namespace: 'shop.nothing',
      parsedQuery: {
        age: {
          $eq: 1,
        },
      },
      indexFilterSet: false,
      optimizationTimeMillis: 0,
      maxIndexedOrSolutionsReached: false,
      maxIndexedAndSolutionsReached: false,
      maxScansToExplodeReached: false,
      prunedSimilarIndexes: false,
      winningPlan: {
        isCached: false,
        stage: 'EOF',
        type: 'nonExistentNamespace',
      },
      rejectedPlans: [],
    },
    command: {
      find: 'nothing',
      filter: {
        age: 1,
      },
      $db: 'shop',
    },
  },
  valueLooksLikeAPlan: {
    queryPlanner: {
      namespace: 'shop.users',
      parsedQuery: {
        $and: [
          {
            email: {
              $eq: 'a',
            },
          },
          {
            note: {
              $eq: {
                stage: 'COLLSCAN',
              },
            },
          },
        ],
      },
      indexFilterSet: false,
      queryHash: '0AFA0CC6',
      planCacheShapeHash: '0AFA0CC6',
      planCacheKey: '9D621B60',
      optimizationTimeMillis: 0,
      maxIndexedOrSolutionsReached: false,
      maxIndexedAndSolutionsReached: false,
      maxScansToExplodeReached: false,
      prunedSimilarIndexes: false,
      winningPlan: {
        isCached: false,
        stage: 'FETCH',
        filter: {
          note: {
            $eq: {
              stage: 'COLLSCAN',
            },
          },
        },
        inputStage: {
          stage: 'IXSCAN',
          keyPattern: {
            email: 1,
          },
          indexName: 'email_1',
          isMultiKey: false,
          multiKeyPaths: {
            email: [],
          },
          isUnique: false,
          isSparse: false,
          isPartial: false,
          indexVersion: 2,
          direction: 'forward',
          indexBounds: {
            email: ['["a", "a"]'],
          },
        },
      },
      rejectedPlans: [],
    },
    command: {
      find: 'users',
      filter: {
        email: 'a',
        note: {
          stage: 'COLLSCAN',
        },
      },
      $db: 'shop',
    },
  },
};
